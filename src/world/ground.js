// Ground: a terrain mesh at twice the model's grid resolution, painted by a TSL material that reads the
// model's per-cell kinds (road, channel, levee, house; park and building on the CBD) from two small textures.
// Linear filtering gives smooth fields, so roads get rounded corners, kerbs and footpaths without extra
// geometry. On the CBD, land cover comes from public/data/cbd/landcover.webp (1 m, tools/cbd/landcover.mjs): the
// lawn's edge as a distance field (OSM's parks, grass, gardens and woods, and larger patches the 2022 photo saw
// as green, less paths and paved areas), soil and litter under trees, and the riverbank's rock and mud (from the
// 2019 LiDAR and OSM); other ground is paved. Steep drawn ground (cliffs, cuttings) is rock. Settings can instead
// drape the photo itself (photo.webp, 0.5 m; 1 m on the low tier); that is off by default.
// Streets on the CBD come from streets.webp (tools/cbd/streets.mjs): distance fields to the kerb line and to the
// footpath edge, so asphalt, kerb and channel, and concrete footpaths are drawn crisp at any zoom from 1 m
// texels, instead of following the model's 5 m road cells. Railway corridors are left as they were.
import * as THREE from "three/webgpu";
import { surfaceAt, wetAt } from "../water/field.js";
import { reflectGlass } from "../render/probe.js";
import { texture, uniform, positionWorld, normalWorld, normalWorldGeometry, transformNormalToView, select, cameraPosition, vec2, vec3, vec4, float, color, mix, smoothstep, fwidth, max, mx_fractal_noise_float, mx_noise_float, mx_worley_noise_vec2, If, Fn } from "three/tsl";
import { quality, uploadEarly } from "../render/engine.js";
import { releaseLater } from "../render/release.js";
import { groundDetail, kerbAngle, kerbGrad, GRID } from "./grounddetail.js";
import { S, KIND } from "../sim/solver.js";
import { W, cellX, cellZ, groundCell, sampleCells } from "./layout.js";
import { extentOverlay } from "./extent.js";
import { LOOK, uLook } from "../look/block.js";
import { photoSurface, LAYER } from "../look/materials.js";
import { gridChunks, chunkMeshes, fitChunks, chooseChunks } from "./gridlod.js";
import { nightLightAt, nightReflect, signalGlowAt } from "./nightlight.js";
import { uNight } from "../render/sky.js";

const SUB = 2;                       // mesh vertices per model cell along each axis
let mesh, drawn, vxN, vzN, kindTex, urbTex, uVex, uHill, uUrban, zRange;   // mesh: the whole grid (picking, the material); drawn: its chunks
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

const SHOP_GAIN = 0.5, LAMP_GAIN = 1.0;    // how strongly the ground takes the night light map's two parts
function material(zlo, zhi, photo = null, cover = null, streets = null) {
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

  // Phones (the low tier) take three noise layers and reuse them where the desktop takes some twenty: on an iPhone
  // the ground's per-pixel noise was most of the frame (`?costs`, 19 Dec 2026), and most of it is detail too fine to
  // see from the map (grain, rock streaks, mud lumps, puddle shapes, the wrack's tone).
  const LOW = quality === "low";
  const broad = (LOW ? mx_noise_float(p.xz.mul(0.03)) : mx_fractal_noise_float(p.xz.mul(0.03), 3)).mul(0.5).add(0.5);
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
  let wGrass = float(1), wPave = float(0), wTar = float(0), wUnder = float(0), wRock = float(0), wMud = float(0);
  const lay = (k, g, pv, t, u, r = 0, md = 0) => {   // the colour so far gives way to a new surface by k
    const keep = float(1).sub(k);
    wGrass = wGrass.mul(keep).add(k.mul(g)); wPave = wPave.mul(keep).add(k.mul(pv));
    wTar = wTar.mul(keep).add(k.mul(t)); wUnder = wUnder.mul(keep).add(k.mul(u));
    wRock = wRock.mul(keep).add(k.mul(r)); wMud = wMud.mul(keep).add(k.mul(md));
  };
  // Bushland on the higher ground.
  const bush = mix(color("#56633a"), color("#7d7150"), broad);
  const kBush = smoothstep(uHill, uHill.add(3), elev).mul(uUrban.oneMinus());
  col = mix(col, bush, kBush);
  lay(kBush, 0, 0, 0, 1);
  // City paving wherever the CBD has no park, and building pads a shade darker.
  const paving = mix(color("#b8b2a4"), color("#a69f90"), broad).mul(fine.mul(0.05).add(1));
  // (With the land cover map, all of it to begin with: lawn is laid over it below, without the 5 m park cells.)
  const kPave = cover ? uUrban : uUrban.mul(crisp(urb.r, 0.35, 0.65).oneMinus());
  col = mix(col, paving, kPave);
  lay(kPave, 0, 1, 0, 0);
  col = mix(col, color("#99948a"), uUrban.mul(smoothstep(0.5, 0.8, urb.g)));
  // River and creek banks: sand at the edge, mud below. (With the land cover map, the bank is its own, below, and
  // only the bed further out is mud: the sand band read as a beach along every bank.)
  const ch = cell.g;
  if (!cover) {
    col = mix(col, color("#c3ae86"), smoothstep(0.06, 0.24, ch));
    lay(smoothstep(0.06, 0.24, ch), 0, 0, 0, 0);
  }
  col = mix(col, mix(color("#6b5940"), color("#8a775a"), fine.mul(0.5).add(0.5)), smoothstep(0.3, 0.55, ch));
  if (cover) lay(smoothstep(0.3, 0.55, ch), 0, 0, 0, 0, 0, 1);
  // Streets from the model's road cells: footpath, kerb, asphalt (the sample, DEMs, and the CBD until its
  // street layout has loaded). (On the CBD the footpath band runs along every building: darker city stone.)
  const rd = cell.r;
  if (!streets) {
    col = mix(col, mix(color("#d9d2c2"), color("#aaa395"), uUrban), smoothstep(0.38, 0.42, rd));
    col = mix(col, mix(color("#c8c1b2"), color("#9a9487"), uUrban), smoothstep(0.6, 0.62, rd));
    col = mix(col, color("#55585c").mul(fine.mul(0.06).add(1)), smoothstep(0.68, 0.71, rd));
    lay(smoothstep(0.38, 0.42, rd), 0, 1, 0, 0);
    lay(smoothstep(0.68, 0.71, rd), 0, 0, 1, 0);
  }
  const puv = vec2(p.x.div(S.NX * S.DX).add(0.5), p.z.div(S.NY * S.DX).add(0.5));
  // Land cover (CBD, landcover.webp): R distance to the lawn's edge (−2 … 2 m, negative on the lawn), G soil and
  // litter under the grass (trees, beds, woods, worn lawn), B the bank (above ½ rock, below ½ mud). The lawn's
  // edge is a distance field, so it is crisp at any zoom from 1 m texels, ragged by a few centimetres up close.
  let lawnD = null;
  if (cover) {
    const lc = texture(cover, puv);
    const dl = lc.r.mul(4).sub(2), aaL = max(fwidth(dl), 0.02);
    lawnD = dl.add(fine.mul(0.05).mul(nearS));
    const kLawn = smoothstep(aaL.negate(), aaL, lawnD).oneMinus().mul(uUrban);
    const soil = smoothstep(0.1, 0.9, lc.g);
    const under = mix(color("#56713c"), color("#6e6447"), broad).mul(fine.mul(0.08).add(1));
    col = mix(col, mix(lawn, under, soil), kLawn);
    lay(kLawn, float(1).sub(soil), 0, 0, soil);
    // The bank's mud and rock from the map, and steep drawn ground (cliff faces, cuttings, a seawall's face) as rock.
    // Rock: weathered stone, mottled in 3D (not by plan position, which would smear down a face); mud: dark and wet.
    // (Not beside building cells: the ground is drawn dropping under each building there.)
    const steep = smoothstep(0.6, 0.8, (LOOK ? normalWorldGeometry : normalWorld).y).oneMinus().mul(uUrban).mul(smoothstep(0.02, 0.2, urb.g).oneMinus());
    const rockW = lc.b.sub(0.502).div(0.498).clamp(0, 1).max(steep);
    const mudW = float(0.502).sub(lc.b).div(0.502).clamp(0, 1);
    // Mud first, so a steep drawn face over it (a 5 m cell dropping to the bed) is rock, not a mud slope.
    const mudCol = mix(color("#4a4135"), color("#5e5242"), broad).mul(fine.mul(0.08).add(1));
    col = mix(col, mudCol, mudW);
    lay(mudW, 0, 0, 0, 0, 0, 1);
    // Pinkish grey, as the tuff of the Kangaroo Point cliffs and the porphyry of the seawalls, with dark weathering
    // streaks running down the face (noise stretched along height) and paler ledges.
    const rn = LOW ? fine.mul(0.5).add(0.5) : mx_noise_float(p.mul(0.35)).mul(0.5).add(0.5), rn2 = LOW ? fine : mx_noise_float(p.mul(1.7));
    const streak = LOW ? patch : mx_noise_float(p.mul(vec3(0.6, 0.05, 0.6))).mul(0.5).add(0.5);
    const ledge = LOW ? float(0) : smoothstep(0.55, 0.8, mx_noise_float(vec3(p.x.mul(0.05), p.y.mul(0.9), p.z.mul(0.05))).mul(0.5).add(0.5));
    const rockCol = mix(color("#776a62"), color("#9d8d80"), rn).mul(rn2.mul(0.1).add(1))
      .mul(mix(float(1), smoothstep(0.35, 0.75, streak).mul(0.4).add(0.6), steep)).mul(ledge.mul(steep).mul(0.18).add(1));
    col = mix(col, rockCol, rockW);
    lay(rockW, 0, 0, 0, 0, 1, 0);
  }
  // Street layout (CBD): R kerb distance (−4 … 12 m), G footpath-edge distance (−4 … 4 m), B asphalt tone
  // (0 on railway corridors, which keep the colours above).
  let rough = mix(float(0.96), float(0.82), smoothstep(0.68, 0.71, rd));
  if (cover) rough = mix(mix(rough, float(0.9), wRock), float(0.5), wMud);       // mud is wet and smooth
  let kerbD = null, ang = null, calm = null, seams = null, footD = null;
  if (streets) {
    const st = texture(streets, puv);
    const d = st.r.mul(16).sub(4), f = st.g.mul(8).sub(4);
    const notRail = smoothstep(0.08, 0.2, st.b), tone = st.b.sub(0.25).div(0.75).clamp(0, 1);
    const aa = max(fwidth(d), 0.02), aaF = max(fwidth(f), 0.02);
    const below = (x, edge, w) => smoothstep(float(edge).sub(w), float(edge).add(w), x).oneMinus();   // 1 where x < edge, soft over ±w
    // Grain fades out where it would alias (far away or at grazing angles).
    const grainFade = smoothstep(0.08, 0.5, max(fwidth(p.x), fwidth(p.z))).oneMinus();
    const grain = LOW ? float(0) : mx_noise_float(p.xz.mul(3.1)).mul(grainFade);
    // Concrete footpaths and plazas: warm grey, faint slab mottling.
    const slab = LOW ? patch : mx_noise_float(p.xz.mul(0.45)).mul(0.5).add(0.5);
    const pave = mix(color("#b6afa1"), color("#a59e90"), slab).mul(grain.mul(0.035).add(1)).mul(broad.mul(0.06).add(0.97));
    col = mix(col, pave, below(f, 0, aaF).mul(notRail));
    lay(below(f, 0, aaF).mul(notRail), 0, 1, 0, 0);
    // The kerb's direction, for the paving joints: the kerb distance one texel east and south.
    const tx = 1 / (streets.image?.width || S.NX * S.DX), tz = 1 / (streets.image?.height || S.NY * S.DX);
    ang = kerbAngle(st.r, texture(streets, puv.add(vec2(tx, 0))).r, texture(streets, puv.add(vec2(0, tz))).r);
    if (LOOK) {
      // Joints that turn with the kerb met at odd angles wherever it bends. The street look lays them by the kerb's
      // general direction (over 10 m, not 1) and only where the kerb runs straight: round a corner the footpath is
      // plain poured concrete, as many are. More than 5 m from a kerb they all follow the street grid.
      const k = (x, z) => texture(streets, puv.add(vec2(x * tx, z * tz))).r;
      const wide = kerbGrad(k(-5, 0), k(5, 0), k(0, -5), k(0, 5)), here = kerbGrad(st.r, k(1, 0), st.r, k(0, 1));
      const straight = here.normalize().dot(wide.normalize()).abs(), plaza = smoothstep(4.4, 4.6, d);
      calm = mix(smoothstep(0.97, 0.985, straight).mul(smoothstep(0.02, 0.05, wide.length())), float(1), plaza);
      ang = select(uLook.greaterThan(0.001), select(plaza.greaterThan(0.5), float(GRID), kerbAngle(float(0), wide.x, wide.y)), ang);
    }
    kerbD = d; footD = f;
    // Kerb and channel: kerb top (0 … 0.2 m outside the line), a dark hairline for the kerb face's shadow,
    // and a concrete channel 0.45 m wide on the road side.
    const kerbTop = color("#cdc8bc"), channel = color("#a4a097"), faceShadow = color("#5f5c57");
    col = mix(col, kerbTop, below(d, 0.2, aa).mul(smoothstep(aa.negate(), aa, d)).mul(notRail));
    col = mix(col, channel, below(d, 0, aa).mul(smoothstep(float(-0.45).sub(aa), float(-0.45).add(aa), d)).mul(notRail));
    col = mix(col, faceShadow, smoothstep(aa.mul(-1.5), float(0), d).mul(below(d, 0.03, aa)).mul(0.55).mul(notRail));
    // Asphalt: each street its own shade, resurfaced patches, aggregate grain, dust along the channel.
    const patchN = LOW ? patch.mul(2.4).sub(1.2) : mx_noise_float(p.xz.mul(0.035)).add(mx_noise_float(p.xz.mul(0.11)).mul(0.4));
    let tar = mix(color("#404347"), color("#5b5e62"), tone);
    tar = tar.mul(smoothstep(0.25, 0.4, patchN).mul(-0.07).add(1));
    tar = tar.mul(grain.mul(0.06).add(1));
    tar = mix(tar, color("#6d6c68"), smoothstep(-1.4, -0.45, d).mul(0.35));
    const onTar = below(d, -0.45, aa).mul(notRail);
    col = mix(col, tar, onTar);
    lay(onTar, 0, 0, 1, 0);
    seams = { n: patchN, fw: fwidth(patchN) };
    rough = mix(rough, float(0.86), onTar);
  }
  // Aerial photo drape (CBD, Settings): replaces the painted ground, under the levees.
  if (photo) col = mix(col, texture(photo, puv).rgb, uPhoto);
  // Detail by surface within about 35 m of the camera (not over the photo, whose own grain is the detail).
  const wk = photo ? uPhoto.oneMinus() : float(1);
  col = col.mul(groundDetail({
    p, d: kerbD, ang, calm, patch: seams, fw: max(fwidth(p.x), fwidth(p.z)), low: quality === "low", lawn: lawnD, fp: footD,
    // The places' paving (malls, squares, parks) from the land cover map's G off the lawn: no new texture.
    place: cover ? { tex: cover, span: [S.NX * S.DX, S.NY * S.DX], size: [cover.image?.width || S.NX * S.DX, cover.image?.height || S.NY * S.DX] } : null,
    w: { grass: wGrass.mul(wk), pave: wPave.mul(wk), tar: wTar.mul(wk), under: wUnder.mul(wk), rock: cover ? wRock.mul(wk) : null, mud: cover ? wMud.mul(wk) : null },
  }));
  // The street look: asphalt and concrete from photographs (look/materials.js), the road in a neutral grey (the
  // drawn one is blue-grey, and under a blue sky read as navy).
  let photo3 = null;
  if (LOOK) {
    const kT = wTar.clamp(0, 1).toVar(), kP = wPave.clamp(0, 1).toVar(), near3 = smoothstep(70, 140, p.sub(cameraPosition).length()).oneMinus();
    photo3 = photoSurface({ uv: vec2(p.x, p.z.negate()), layer: select(kT.greaterThan(kP), float(LAYER.asphalt), float(LAYER.concrete)), k: uLook.mul(near3).mul(max(kT, kP)), ground: true,
      cracks: smoothstep(0.7, 0.8, patch).mul(0.75) });   // cracked where the road is old, in patches of a hundred metres or so
    const grey = col.dot(vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(1.48, 1.36, 1.2).mul(grey), kT.mul(uLook)).mul(mix(vec3(1), photo3.tone, mix(float(0.65), float(1), kT)));
    rough = mix(rough, photo3.rough.max(0.55), photo3.k);
  }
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
  // hollows of the paving and asphalt, near mirrors. Grass takes less of it. Not under the aerial photo.
  const wa = wetAt(p, vec2(fine, fine.mul(-0.7)).mul(0.9)), noPhoto = photo ? uPhoto.oneMinus() : float(1);
  const hard = float(1).sub(wGrass).mul(noPhoto).toVar();   // paving, asphalt, soil: what turns glossy
  const left = smoothstep(0.0, 0.15, over);                 // under the water itself it doesn't matter
  const wetK = wa.wet.mul(left).toVar();
  const pudN = (LOW ? patch.mul(0.6).add(fine.mul(0.2)).add(0.2) : mx_noise_float(p.xz.mul(0.09)).mul(0.6).add(mx_noise_float(p.xz.mul(0.37)).mul(0.4)).mul(0.5).add(0.5)).toVar();
  const pud0 = smoothstep(0.62, 0.78, pudN).mul(smoothstep(0.45, 0.85, wa.wet)).mul(hard).mul(uUrban);
  col = col.mul(wetK.mul(hard.mul(0.5).add(wGrass.mul(0.15))).oneMinus());
  rough = mix(rough, mix(rough, float(0.5), hard), wetK);
  // Mud: where the water stood (from 2 cm deep at its deepest), once it has gone. Dark, wet and glossy at first,
  // drying over the next day to a duller brown and only after about two days to a pale film; thicker (less of the
  // paving showing) the deeper the water stood, lumpier in places, thinner on grass. Along the highest edge the water
  // reached, a tide line: a dark band of wrack (leaves, twigs, litter) a hand or so wide, ragged and broken, laid as
  // a distance from that edge in metres (the signed deepest water over its own slope per metre on screen), so it
  // keeps its width at any slope; from afar (a pixel over 5–20 cm) it fades to a faint shade, or it read as an inked
  // outline from the map. Drawn for the look: the model knows where and how deep the water stood, not what it left.
  const age = wa.age, lump = LOW ? fine.mul(0.35).add(0.5) : mx_noise_float(p.xz.mul(0.31)).mul(0.35).add(mx_noise_float(p.xz.mul(0.95)).mul(0.15)).add(0.5);
  const thick = smoothstep(0.0, 0.6, wa.silt).mul(0.6).add(lump.mul(0.4)).clamp(0, 1);
  const mudK = smoothstep(0.02, 0.12, wa.peak).mul(left).mul(noPhoto).mul(mix(float(1), float(0.75), wGrass)).toVar();
  const fwM = max(fwidth(p.x), fwidth(p.z));
  // Fine mottling, and once it has dried pale, a net of shrinkage cracks; both fade out before they would shimmer.
  const mott = LOW ? float(0) : mx_noise_float(p.xz.mul(2.3)).mul(smoothstep(0.05, 0.2, fwM).oneMinus());
  // (Cracks are the edges of Worley cells about 0.45 m across, worked out only where they show: in a branch.)
  const crackOn = LOW ? float(0) : smoothstep(0.65, 0.95, age).mul(smoothstep(0.02, 0.06, fwM).oneMinus()).mul(mudK);
  const crack = Fn(() => {
    const c = float(0).toVar();
    If(crackOn.greaterThan(0.002), () => { const w = mx_worley_noise_vec2(p.xz.mul(2.2)); c.assign(smoothstep(0.0, 0.06, w.y.sub(w.x)).oneMinus().mul(crackOn)); });
    return c;
  })();
  const mudCol = mix(mix(mix(color("#564431"), color("#6b5639"), smoothstep(0.03, 0.25, age)),
    color("#857258"), smoothstep(0.25, 0.6, age)), color("#ad9e82"), smoothstep(0.7, 1.0, age))
    .mul(lump.mul(0.3).add(0.85)).mul(mott.mul(0.08).add(1)).mul(crack.mul(0.35).oneMinus());
  col = mix(col, mudCol, mudK.mul(thick.mul(0.35).add(0.6)));
  const mudWet = mudK.mul(smoothstep(0.03, 0.3, age).oneMinus()).toVar();
  rough = mix(rough, mix(mix(float(0.22), float(0.62), lump), float(0.93), smoothstep(0.03, 0.3, age)), mudK);   // wet: glossy in the hollows, duller on the ridges
  const slope = max(fwidth(wa.peak).div(fwM), 0.004);
  const edge = wa.peak.div(slope).add(0.12).add((LOW ? fine : mx_noise_float(p.xz.mul(0.8))).mul(0.12)).abs();   // m from the band's middle
  const half = float(0.11), aaT = fwM.mul(0.7);
  const tide = smoothstep(half.add(aaT), half.sub(aaT).max(0), edge).mul(half.mul(2).div(max(aaT.mul(2), half.mul(2))).min(1))
    .mul(LOW ? float(0.65) : smoothstep(0.3, 0.6, mx_noise_float(p.xz.mul(1.9)).mul(0.5).add(0.5)).mul(0.7).add(0.3))
    .mul(smoothstep(0.08, 0.3, over)).mul(noPhoto).mul(smoothstep(0.05, 0.2, fwM).mul(-0.85).add(1)).toVar();   // faint from the map
  const wrack = LOW ? color("#352d22") : mix(color("#2a241b"), color("#4a3f2e"), smoothstep(0.55, 0.8, mx_noise_float(p.xz.mul(4.3)).mul(0.5).add(0.5)));
  col = mix(col, wrack, tide.mul(0.85));
  rough = mix(rough, float(0.8), tide);
  // While the mud is wet, water stands in its hollows: still, dark mirrors of the sky and the street.
  const pudM = smoothstep(0.66, 0.8, pudN).mul(mudWet).mul(uUrban).toVar();
  const pud = pud0.max(pudM).toVar();
  col = col.mul(pud.mul(0.1).oneMinus()).mul(pudM.mul(0.25).oneMinus());
  rough = mix(rough, float(0.05), pud);
  // Puddles mirror the street (the reflection probe, walking); wet paving keeps the sky's dim fill: at even a
  // fifth of the probe's street radiance, wet paving washed out to a pale blue instead of reading darker.
  const shine = pud.mul(0.8).add(mudWet.mul(0.15));
  // After dark, pale paving is toned down: lit by the dusk's moonlight and the lamps and shops, the city's pale
  // stone and concrete (Queen Street Mall's setts most) read as a lit tan sheet. Brightness over 0.1 (linear) is
  // compressed (pale paving at 0.43 to about 0.2), hard ground only, so asphalt, grass and mud hardly change;
  // × uNight, so the day is as before.
  const lumC = col.dot(vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, col.div(lumC.sub(0.1).max(0).mul(3.5).add(1)), uNight.mul(hard));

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
  const glossy = wetK.mul(hard).add(pud).add(mudWet.mul(0.6)).min(1);
  // Behind a branch on the night uniform (uniform control flow, so texture sampling is allowed in it): by day the
  // ground skips it, which kept the map view's frame time at its old cost.
  const refl = quality === "low" ? vec3(0) : Fn(() => {
    const r = vec3(0).toVar();
    If(uNight.greaterThan(0.01), () => { r.assign(nightReflect(mix(float(0.14), float(0.04), pud)).mul(glossy)); });
    return r;
  })();
  // The light is taken by the ground's colour softly compressed (c / (1 + 1.6 c)), with a floor so dark asphalt still
  // shows its pool, and the light itself compressed where pools overlap: taken straight, pale paving under a lamp
  // took almost half its colour again as glow and read as snow, and a floor of 0.2 turned asphalt tan.
  const take = (lo) => max(col.div(col.mul(1.6).add(1)), vec3(lo));
  const soft = (x) => x.div(x.mul(0.7).add(1));
  m.emissiveNode = take(0.06).mul(vec3(1, 0.86, 0.68)).mul(soft(nl.shop).mul(SHOP_GAIN))
    .add(take(0.11).mul(vec3(1, 0.76, 0.5)).mul(soft(nl.lamp).mul(LAMP_GAIN)))
    .add(take(0.11).mul(signalGlowAt(p.xz)).mul(glossy.mul(0.4).add(0.7)))
    .add(refl).mul(uNight);
  m.roughnessNode = rough;
  if (photo3) {                             // the surface's own slope, less where water lies on it
    const s = photo3.n.mul(pud.oneMinus()).mul(0.7);
    m.normalNode = transformNormalToView(normalWorldGeometry.add(vec3(s.x, 0, s.y.negate())).normalize());
  }
  // Walking, wet ground mirrors the street from the reflection probe (probe.js), as glass does; dry ground keeps
  // the sky's environment.
  reflectGlass(m, shine);
  m.userData.photo = photo; m.userData.cover = cover; m.userData.streets = streets;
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
    uploadEarly(t);                            // up to the GPU between the city's building steps, not on the first frame
    return t;
  });
}

// Drape the aerial photo (true) or show the map colours (false) on tiles that have a photo. The photo is only
// fetched once it is first switched on.
let wantPhoto = null;
// The photo's material leaves out the land cover map, which can't be seen under it: the ground is at WebGPU's
// 16 sampled textures a fragment shader, and with both it took 17 and failed to draw. Turning the photo off
// swaps the land cover back in.
export function setGroundPhoto(on) {
  photoOn = on; uPhoto.value = on ? 1 : 0;
  if (!wantPhoto || !mesh) return;
  if (on !== !!mesh.material.userData.photo) swapIn();
}
function swapIn() {
  const m = mesh, urls = [m.userData.coverUrl, photoOn ? wantPhoto : null, m.userData.streetsUrl];
  Promise.all(urls.map((u, k) => u ? loadTex(u, k === 1).catch(e => { console.warn("ground texture not loaded:", u, e); return null; }) : null)).then(([s, ph, st]) => {
    if (mesh !== m || (!s && !ph && !st)) return;
    const old = m.material;
    m.material = material(zRange[0], zRange[1], ph, ph ? null : s, st);
    old.dispose();
  });
}

export function buildGround(scene, { photo: photoUrl = null, landcover: coverUrl = null, streets: streetsUrl = null } = {}) {
  if (mesh) { scene.remove(drawn); drawn.children.forEach(c => c.geometry.dispose()); mesh.geometry.dispose(); mesh.material.dispose(); }
  kindTex?.dispose();
  kindTex = new THREE.DataTexture(kindData(), S.NX, S.NY, THREE.RGBAFormat);
  kindTex.magFilter = kindTex.minFilter = THREE.LinearFilter;
  kindTex.needsUpdate = true;
  urbTex?.dispose();
  urbTex = new THREE.DataTexture(urbanData(), S.NX, S.NY, THREE.RGBAFormat);
  urbTex.magFilter = urbTex.minFilter = THREE.LinearFilter;
  urbTex.needsUpdate = true;

  const vx = (S.NX - 1) * SUB + 1, vz = (S.NY - 1) * SUB + 1;
  // Phones (the low tier) keep no index for the whole grid: it was 16 MB on the CPU for picking, and phones pick by
  // marching over the height grid instead (world/index.js); their normals come from the grid itself (gridNormals).
  const low = quality === "low";
  const pos = new Float32Array(vx * vz * 3), idx = new Uint32Array(low ? 0 : (vx - 1) * (vz - 1) * 6);
  for (let b = 0; b < vz; b++) for (let a = 0; a < vx; a++) {
    const o = (b * vx + a) * 3;
    pos[o] = cellX(a / SUB); pos[o + 2] = cellZ(b / SUB);
  }
  if (!low) for (let b = 0, k = 0; b < vz - 1; b++) for (let a = 0; a < vx - 1; a++, k += 6) {
    const p0 = b * vx + a, p1 = p0 + 1, p2 = p0 + vx, p3 = p2 + 1;
    idx[k] = p0; idx[k + 1] = p2; idx[k + 2] = p1; idx[k + 3] = p1; idx[k + 4] = p2; idx[k + 5] = p3;
  }
  for (let o = 0; o < pos.length; o += 3) pos[o + 1] = sampleCells(pos[o], pos[o + 2], groundCell) * W.vex;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(pos.length), 3));
  if (low) g.setDrawRange(0, 0);   // nothing to draw or hit: the chunks draw the ground
  else g.setIndex(new THREE.BufferAttribute(idx, 1));
  vxN = vx; vzN = vz;

  let zlo = Infinity, zhi = -Infinity;
  for (const v of S.z) { if (v < zlo) zlo = v; if (v > zhi) zhi = v; }
  zRange = [zlo, zhi];
  wantPhoto = photoUrl;
  const ph = photoOn && photoUrl ? photos.get(photoUrl) : null, sf = coverUrl ? photos.get(coverUrl) : null, sl = streetsUrl ? photos.get(streetsUrl) : null;
  mesh = new THREE.Mesh(g, material(zlo, zhi, ph || null, ph ? null : sf || null, sl || null));
  mesh.userData.coverUrl = coverUrl; mesh.userData.streetsUrl = streetsUrl;
  if ((coverUrl && !sf) || (streetsUrl && !sl) || (photoOn && photoUrl && !ph)) swapIn();
  // What the scene draws: the grid in chunks, fine near the camera and coarse beyond (gridlod.js), each reading the
  // whole mesh's material (swapped when the photo or the textures come in). `mesh` itself isn't in the scene; it
  // stays for picking (pick() and kerb.js read it) and for the normals over the whole grid.
  drawn = chunkMeshes(gridChunks(vx, vz, k => pos[3 * k + 1]), vx, { position: g.attributes.position, normal: g.attributes.normal }, null);
  drawn.name = "ground";
  for (const c of drawn.children) {
    Object.defineProperty(c, "material", { get: () => mesh.material, set() {}, configurable: true });
    c.receiveShadow = c.castShadow = true;
  }
  mesh.receiveShadow = mesh.castShadow = true;
  scene.add(drawn);
  refreshGround();
  releaseLater(drawn.children[0]?.geometry, ["position", "normal"]);   // phones: the chunks' 20 MB index, once uploaded
  return mesh;
}

// Heights and kinds changed (levee edits, exaggeration): rewrite vertex heights and the kind texture.
export function refreshGround() {
  const p = mesh.geometry.attributes.position, a = p.array;
  for (let o = 0; o < a.length; o += 3) a[o + 1] = sampleCells(a[o], a[o + 2], groundCell) * W.vex;
  p.needsUpdate = true;
  if (quality === "low") gridNormals(a, mesh.geometry.attributes.normal, vxN, vzN);
  else mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
  fitChunks(drawn, vxN);
  kindData();
  kindTex.needsUpdate = true;
  uVex.value = W.vex;
}

// Normals for the grid as three's computeVertexNormals gives them for its triangles (each quad p0 p2 p1, p1 p2 p3;
// unnormalised face normals summed at each corner, then normalised), without an index.
function gridNormals(a, nAttr, vx, vz) {
  const n = nAttr.array;
  n.fill(0);
  const add = (i, j, k) => {
    const ax = a[3 * i], ay = a[3 * i + 1], az = a[3 * i + 2], bx = a[3 * j], by = a[3 * j + 1], bz = a[3 * j + 2];
    const cbx = a[3 * k] - bx, cby = a[3 * k + 1] - by, cbz = a[3 * k + 2] - bz, abx = ax - bx, aby = ay - by, abz = az - bz;
    const x = cby * abz - cbz * aby, y = cbz * abx - cbx * abz, z = cbx * aby - cby * abx;
    for (const v of [i, j, k]) { n[3 * v] += x; n[3 * v + 1] += y; n[3 * v + 2] += z; }
  };
  for (let b = 0; b < vz - 1; b++) for (let c = 0; c < vx - 1; c++) {
    const p0 = b * vx + c, p1 = p0 + 1, p2 = p0 + vx, p3 = p2 + 1;
    add(p0, p2, p1); add(p1, p2, p3);
  }
  for (let v = 0; v < n.length; v += 3) {
    const l = Math.hypot(n[v], n[v + 1], n[v + 2]) || 1;
    n[v] /= l; n[v + 1] /= l; n[v + 2] /= l;
  }
  nAttr.needsUpdate = true;
}

// Each frame, with the camera's position: which chunks of the ground are drawn in full (gridlod.js).
export const groundLod = (p, fine) => chooseChunks(drawn, p, fine);
