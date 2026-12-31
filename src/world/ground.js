// Ground: a terrain mesh at twice the model's grid resolution, painted by a TSL material that reads the
// model's per-cell kinds (road, channel, levee, house; park and building on the CBD) from a small texture.
// Linear filtering gives smooth fields, so roads get rounded corners, kerbs and footpaths without extra
// geometry. On the CBD, land cover comes from public/data/cbd/landcover.webp (1 m, tools/cbd/landcover.mjs): the
// lawn's edge as a distance field (OSM's parks, grass, gardens and woods, and larger patches the 2022 photo saw
// as green, less paths and paved areas), soil and litter under trees, and the riverbank's rock and mud (from the
// 2019 LiDAR and OSM); other ground is paved. Steep drawn ground (cliffs, cuttings) is rock. Settings can instead
// drape the photo itself (photo.webp, 0.5 m; 1 m on the low tier); that is off by default.
// Streets on the CBD come from streets.webp (tools/cbd/streets.mjs): distance fields to the kerb line and to the
// footpath edge, so asphalt, kerb and channel, and concrete footpaths are drawn crisp at any zoom from 1 m
// texels, instead of following the model's 5 m road cells. Railway corridors are left as they were. Wheel tracks, oil,
// seams, patches and the grime along walls are laid by the street map's spare channel (wearmaps.js).
import * as THREE from "three/webgpu";
import { uRainWet, surfaceAt, wetAt } from "../water/field.js";
import { noise2 } from "../water/noise.js";
import { uRain } from "../water/surface.js";
import { wearNodes } from "./wearmaps.js";
import { reflectGlass, uOn } from "../render/probe.js";
import { texture, uniform, positionWorld, normalWorld, normalWorldGeometry, transformNormalToView, select, cameraPosition, vec2, vec3, vec4, float, color, mix, smoothstep, fwidth, max, abs, fract, cos, sin, atan, floor, round, length, time, min, If, Fn } from "three/tsl";
import { quality, uploadEarly } from "../render/engine.js";
import { releaseLater } from "../render/release.js";
import { groundDetail, kerbAngle, kerbGrad, GRID, h3 } from "./grounddetail.js";
import { S, KIND } from "../sim/solver.js";
import { W, cellX, cellZ, meshGround } from "./layout.js";
import { extentOverlay } from "./extent.js";
import { LOOK, uLook } from "../look/block.js";
import { photoSurface, LAYER } from "../look/materials.js";
import { gridChunks, chunkMeshes, fitChunks, chooseChunks } from "./gridlod.js";
import { nightLightAt, lampRGB, nightReflect, signalGlowAt, shelterAt } from "./nightlight.js";
import { uNight, uHaze } from "../render/sky.js";
import { whole } from "./pace.js";

const SUB = 2;                       // mesh vertices per model cell along each axis
let mesh, drawn, vxN, vzN, kindTex, uVex, uHill, uUrban, zRange;   // mesh: the whole grid (picking, the material); drawn: its chunks
const uPhoto = uniform(0);                    // 1 drapes the aerial photo where one is loaded, 0 the map colours
const photos = new Map();                     // url -> texture, kept across rebuilds (the CBD reloads often)
let photoOn = false;

// The cells' kinds, two pictures one above the other in one texture (the ground's shader is at its limit of 16):
//   above  R road, G channel, B levee, A house pad
//   below  R park, G building, B how far the ground dips there (hollows), where rain stands in puddles
// with a spare row at each one's edge, so reading one with linear filtering never mixes in the other.
const kindRows = () => 2 * S.NY + 4;
function kindData() {
  const { NX, NY } = S, size = NX * kindRows() * 4, d = kindTex?.image.data.length === size ? kindTex.image.data : new Uint8Array(size), dip = hollows();
  const put = (row, j) => {
    for (let i = 0, c = j * NX, o = (1 + row) * NX * 4, u = (NY + 3 + row) * NX * 4; i < NX; i++, c++, o += 4, u += 4) {
      const k = S.kind[c];
      d[o] = k === KIND.ROAD ? 255 : 0; d[o + 1] = k === KIND.CHANNEL ? 255 : 0; d[o + 2] = k === KIND.LEVEE ? 255 : 0; d[o + 3] = k === KIND.ROOF ? 255 : 0;
      d[u] = k === KIND.PARK ? 255 : 0; d[u + 1] = k === KIND.BUILDING ? 255 : 0; d[u + 2] = dip[c];
    }
  };
  for (let j = -1; j <= NY; j++) put(j, Math.max(0, Math.min(NY - 1, j)));
  return d;
}
// How far each cell lies below the ground round it (the mean of the open cells one and two cells off), 0 at level or above … 255
// at 12 cm: the model's own ground, so a puddle is drawn where the street really dips.
function hollows() {
  const { NX, NY, z, kind } = S, out = new Uint8Array(NX * NY), solid = k => k === KIND.BUILDING || k === KIND.ROOF || k === KIND.CHANNEL || k === KIND.LEVEE;
  for (let j = 2; j < NY - 2; j++) for (let i = 2; i < NX - 2; i++) {
    const c = j * NX + i; if (solid(kind[c])) continue;
    let s = 0, n = 0;
    for (const o of [1, -1, NX, -NX, 2, -2, 2 * NX, -2 * NX, NX + 1, NX - 1, 1 - NX, -1 - NX]) if (!solid(kind[c + o])) { s += Math.min(z[c + o] - z[c], 0.3); n++; }
    if (n > 5) out[c] = Math.max(0, Math.min(255, s / n / 0.12 * 255));
  }
  return out;
}

const SHOP_GAIN = 0.5, LAMP_GAIN = 1.0;    // how strongly the ground takes the night light map's two parts
function material(zlo, zhi, photo = null, cover = null, streets = null) {
  uVex = uniform(W.vex);
  uHill = uniform(S.proc ? 6.5 : zlo + 0.62 * (zhi - zlo));
  uUrban = uniform(S.scene === "cbd" ? 1 : 0);
  const p = positionWorld;
  const uv = vec2(p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX), p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5));   // across 0 … 1, down in cells
  const rowUv = uv.y.clamp(0, S.NY), kinds = texture(kindTex), kindAt = r => kinds.sample(vec2(uv.x, rowUv.add(r).div(kindRows())));
  const cell = kindAt(1), urb = kindAt(S.NY + 3);
  const elev = p.y.div(uVex);

  // Noise, from the water's small texture (water/noise.js): two unrelated noises a read, each about −0.7 … 0.7, at sizes from
  // 140 m to 14 cm. Worked out by function instead, as it was until 22 Dec 2026, each was written out in full at every use, some
  // thirty times, and the ground took 4.4 s to compile. Each is turned its own way, so the texture's own repeat (32 lumps)
  // never lines up with the streets or with another's. They fade out by themselves once too fine for the pixels (mipmaps).
  // Phones read three.
  const LOW = quality === "low";
  const lumps = (perM, turn) => { const c = Math.cos(turn) * perM, s = Math.sin(turn) * perM; return noise2(vec2(p.x.mul(c).sub(p.z.mul(s)), p.x.mul(s).add(p.z.mul(c)))).toVar(); };
  const n140 = lumps(0.007, 0.35), n33 = lumps(0.03, 0.9), n17 = lumps(0.6, 1.2);
  const n9 = LOW ? n33 : lumps(0.11, 1.6), n3 = LOW ? n17 : lumps(0.37, 2.3), n1 = LOW ? n17 : lumps(0.93, 0.55), n04 = LOW ? n17 : lumps(2.6, 2.9), n01 = LOW ? n17 : lumps(7.3, 0.15);
  const broad = (LOW ? n33.x : n33.x.add(n9.x.mul(0.4))).mul(0.5).add(0.5);
  const fine = n17.x;
  // Near the viewer, soft blends between surfaces (the 5 m park cells, the 1 m photo read) become sharper, ragged
  // edges: a blend over metres reads as a smear at your feet.
  const camD = p.sub(cameraPosition).length().toVar(), nearS = smoothstep(28, 40, camD).oneMinus();
  const crisp = (x, lo = 0.36, hi = 0.64) => mix(smoothstep(lo, hi, x), smoothstep(0.42, 0.58, x.add(fine.mul(0.16))), nearS);
  const patch = n140.x.mul(0.5).add(0.5);
  const fwM = max(fwidth(p.x), fwidth(p.z)).toVar();   // metres a pixel

  // Lawns and paddocks: two greens, sun-dried patches, a little grain.
  let col = mix(color("#4d7431"), color("#7a9443"), broad);
  col = mix(col, color("#a89c5c"), smoothstep(0.45, 0.85, patch).mul(0.55));
  col = col.mul(fine.mul(0.09).add(1));
  const lawn = col;
  // Weights of each surface for the detail near the viewer (grounddetail.js), kept alongside the colour.
  let wGrass = float(1), wPave = float(0), wTar = float(0), wUnder = float(0), wRock = float(0), wMud = float(0), cliff = null;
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
  const coverT = cover ? texture(cover) : null, streetsT = streets ? texture(streets) : null;
  if (cover) {
    const lc = coverT.sample(puv);
    const dl = lc.r.mul(4).sub(2), aaL = max(fwidth(dl), 0.02);
    lawnD = dl.add(fine.mul(0.05).add(LOW ? 0 : n01.x.mul(0.02)).mul(nearS));
    const kLawn = smoothstep(aaL.negate(), aaL, lawnD).oneMinus().mul(uUrban);
    // Near the viewer the map's even share of soil breaks up into what it stands for: thin grass and patches of bare earth
    // half a metre to three metres across (one olive tone read as felt).
    const soil0 = smoothstep(0.1, 0.9, lc.g), soil = LOW ? soil0 : mix(soil0, smoothstep(0.34, 0.66, lc.g.mul(0.62).add(0.12).add(n1.x.mul(0.26)).add(n3.y.mul(0.3)).add(n04.x.mul(0.24)).add(n01.y.mul(0.2))).mul(lc.g.mul(0.5).add(0.5)).add(smoothstep(0.15, 0.7, lc.g).mul(0.16)).min(1), nearS).toVar();
    const under = mix(mix(color("#56713c"), color("#6e6447"), broad), mix(color("#665b40"), color("#7d7050"), n04.y.mul(0.5).add(0.5)), LOW ? float(0) : nearS.mul(0.7)).mul(fine.mul(0.08).add(1));
    // Grass left among the bare patches is thin and dull (it was as bright as open lawn, and in rain read as lime on brown).
    const thin = LOW ? lawn : mix(lawn, mix(lawn, under, 0.3).mul(0.84), smoothstep(0.12, 0.6, lc.g).mul(nearS));
    col = mix(col, mix(thin, under, soil), kLawn);
    lay(kLawn, float(1).sub(soil), 0, 0, soil);
    // The bank's mud and rock from the map, and steep drawn ground (cliff faces, cuttings, a seawall's face) as rock.
    // Rock: weathered stone, mottled along and up the face (not by plan position, which would smear down it); mud: dark and wet.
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
    const sx = p.x.add(p.z), sz = p.x.sub(p.z);
    const face = LOW ? null : noise2(vec2(sx.mul(0.3), p.y.mul(0.42).add(sz.mul(0.1)))), run = LOW ? null : noise2(vec2(sx.mul(0.45), p.y.mul(0.05).add(sz.mul(0.16)))).toVar();
    const rn = LOW ? fine.mul(0.5).add(0.5) : face.x.mul(0.5).add(0.5), rn2 = LOW ? fine : n1.x;
    const streak = LOW ? patch : run.x.mul(0.5).add(0.5);
    const lvl = LOW ? null : noise2(vec2(sx.mul(0.05), p.y.mul(0.9))).toVar();
    const ledge = LOW ? float(0) : smoothstep(0.55, 0.8, lvl.x.mul(0.5).add(0.5));
    const rockCol = mix(color("#776a62"), color("#9d8d80"), rn).mul(rn2.mul(0.1).add(1))
      .mul(mix(float(1), smoothstep(0.35, 0.75, streak).mul(0.4).add(0.6), steep)).mul(ledge.mul(steep).mul(0.18).add(1));
    // A river cliff or cutting (steep, and above the banks) is Brisbane tuff as photographed at Kangaroo Point: tan and
    // pinkish grey with ochre patches, in broad blocks of slightly different shade, with dark weathering running down it.
    // (All from the readings above. The broken faces themselves are grounddetail.js's, near the viewer.)
    cliff = steep.mul(smoothstep(4.4, 6, p.y)).toVar();
    const block = LOW ? float(1) : smoothstep(-0.25, 0.25, run.y).mul(0.2).add(smoothstep(-0.3, 0.3, lvl.y).mul(0.12)).add(0.84);
    const tuff = mix(mix(color("#8d7466"), color("#b8966e"), rn), color("#c99d60"), smoothstep(0.5, 0.85, rn2.mul(0.5).add(0.5)).mul(0.55))
      .mul(block).mul(mix(vec3(1), vec3(0.5, 0.46, 0.47), smoothstep(0.52, 0.85, streak)));
    col = mix(col, mix(rockCol, tuff, cliff), rockW);
    lay(rockW, 0, 0, 0, 0, 1, 0);
  }
  // Street layout (CBD): R kerb distance (−4 … 12 m), G footpath-edge distance (−4 … 4 m), B asphalt tone
  // (0 on railway corridors, which keep the colours above). A, once the wear map is in: lanes across the road, and behind
  // the kerb the distance to a building's wall (wear-worker.js).
  let rough = mix(float(0.96), float(0.82), smoothstep(0.68, 0.71, rd));
  if (cover) rough = mix(mix(rough, float(0.9), wRock), float(0.5), wMud);       // mud is wet and smooth
  let kerbD = null, ang = null, calm = null, footD = null, gutter = float(0), rut = float(0), slabK = null;
  if (streets) {
    const st = streetsT.sample(puv).toVar();
    const d = st.r.mul(16).sub(4).toVar(), f = st.g.mul(8).sub(4);
    const notRail = smoothstep(0.08, 0.2, st.b), tone = st.b.sub(0.25).div(0.75).clamp(0, 1);
    const aa = max(fwidth(d), 0.02).toVar(), aaF = max(fwidth(f), 0.02);
    const below = (x, edge, w) => smoothstep(float(edge).sub(w), float(edge).add(w), x).oneMinus();   // 1 where x < edge, soft over ±w
    const line = (x, hw) => { const w = max(float(hw), fwM.mul(0.6)); return smoothstep(w.mul(0.5), w.mul(1.3), abs(x)).oneMinus().mul(float(hw).div(w)); };   // a line hw m either side of 0, fading once under a pixel
    const grain = LOW ? float(0) : n04.x;
    // Concrete footpaths and plazas: warm grey, faint slab mottling.
    const slab = LOW ? patch : n3.x.mul(0.5).add(0.5);
    const pave = mix(color("#b6afa1"), color("#a59e90"), slab).mul(grain.mul(0.035).add(1)).mul(broad.mul(0.06).add(0.97));
    col = mix(col, pave, below(f, 0, aaF).mul(notRail));
    lay(below(f, 0, aaF).mul(notRail), 0, 1, 0, 0);
    // The kerb's direction, for the paving joints: the kerb distance one texel east and south.
    const tx = 1 / (streets.image?.width || S.NX * S.DX), tz = 1 / (streets.image?.height || S.NY * S.DX);
    const stE = streetsT.sample(puv.add(vec2(tx, 0))), stS = streetsT.sample(puv.add(vec2(0, tz)));
    ang = kerbAngle(st.r, stE.r, stS.r);
    if (LOOK) {
      // Joints that turn with the kerb met at odd angles wherever it bends. The street look lays them by the kerb's
      // general direction (over 10 m, not 1) and only where the kerb runs straight: round a corner the footpath is
      // plain poured concrete, as many are. More than 5 m from a kerb they all follow the street grid.
      const k = (x, z) => streetsT.sample(puv.add(vec2(x * tx, z * tz))).r;
      const wide = kerbGrad(k(-5, 0), k(5, 0), k(0, -5), k(0, 5)), here = kerbGrad(st.r, stE.r, st.r, stS.r);
      const straight = here.normalize().dot(wide.normalize()).abs(), plaza = smoothstep(4.4, 4.6, d);
      calm = smoothstep(0.97, 0.985, straight).mul(smoothstep(0.02, 0.05, wide.length()));
      ang = select(uLook.greaterThan(0.001), select(plaza.greaterThan(0.5), float(GRID), kerbAngle(float(0), wide.x, wide.y)), ang).toVar();
    }
    kerbD = d; footD = f;
    // Kerb and channel: kerb top (0 … 0.2 m outside the line), a dark hairline for the kerb face's shadow, and a concrete
    // channel 0.45 m wide on the road side, cast in 2.4 m lengths, its low side (at the kerb) stained by what runs along it.
    const kerbTop = color("#c2bdb0"), channel = color("#a19d93"), faceShadow = color("#5f5c57");
    const kTop = below(d, 0.2, aa).mul(smoothstep(aa.negate(), aa, d)).mul(notRail), kChan = below(d, 0, aa).mul(smoothstep(float(-0.45).sub(aa), float(-0.45).add(aa), d)).mul(notRail).toVar();
    col = mix(col, kerbTop, kTop);
    col = mix(col, channel, kChan);
    if (!LOW) {
      const alongK = p.x.mul(cos(ang)).add(p.z.mul(sin(ang))), joint = float(0.5).sub(abs(fract(alongK.div(2.4)).sub(0.5))).mul(2.4);
      const thin = smoothstep(0.1, 0.3, aa).oneMinus().toVar();       // (from afar the gutter is under a pixel wide: its dirt and puddles broke into black dots)
      const low = smoothstep(-0.3, -0.05, d).mul(kChan).mul(thin), dirt = n3.y.mul(0.5).add(n04.y.mul(0.35)).add(0.55).clamp(0, 1);
      col = col.mul(low.mul(dirt).mul(0.42).oneMinus()).mul(kTop.mul(smoothstep(0.05, 0.45, n1.y)).mul(0.16).oneMinus());
      col = mix(col, color("#5a4a36"), low.mul(smoothstep(0.12, 0.4, n1.x.mul(0.7).add(n3.x.mul(0.5)).add(n01.y.mul(0.45)))).mul(0.6));                  // leaves and grit
      col = col.mul(line(joint, 0.006).mul(max(kTop, kChan)).mul(calm ?? float(1)).mul(0.6).oneMinus());
      slabK = smoothstep(0.17, 0.2, d).max(smoothstep(-0.5, -0.45, d).oneMinus());
      gutter = smoothstep(-0.52, -0.3, d).mul(smoothstep(-0.04, 0.0, d).oneMinus()).mul(notRail).mul(thin);
    }
    col = mix(col, faceShadow, smoothstep(aa.mul(-1.5), float(0), d).mul(below(d, 0.03, aa)).mul(0.55).mul(notRail));
    // Asphalt: each street its own shade, bleached and stained in broad areas, dust along the channel.
    let tar = mix(color("#454442"), color("#605e59"), tone);
    tar = tar.mul(n33.y.mul(0.16).add(n9.y.mul(0.14)).add(1)).mul(grain.mul(0.05).add(1));
    // (No road is steeper than one in four. Where the drawn ground is, it is the bank beside one, soil and scrub: Coronation Drive's
    // cutting was a hillside of asphalt.)
    const allTar = below(d, -0.45, aa).mul(notRail).toVar(), bank = smoothstep(0.84, 0.93, normalWorldGeometry.y).oneMinus().mul(smoothstep(0.02, 0.2, urb.g).oneMinus()).mul(allTar).toVar();
    const onTar = allTar.sub(bank).toVar();
    let wear = float(1), tarRough = float(0.86);
    if (!LOW) {
      // Which lane this is and where in it (none until the wear map is in, off the roads, or where two roads' lanes meet: the
      // rise from one texel to the next is then no lane's).
      const u = st.a.mul(255 / 253 * 8).sub(8 / 253 + 1), rise = vec2(stE.a.sub(st.a), stS.a.sub(st.a)).length().mul(255 / 253 * 8).toVar();
      const inLane = smoothstep(0.5, 0.62, rise).oneMinus().mul(smoothstep(0.12, 0.17, rise)).mul(st.a.greaterThan(0.004).and(st.a.lessThan(0.975)).select(1, 0)).mul(onTar).toVar();
      const across = fract(u).sub(0.5).toVar(), mid = abs(across), edge = fract(u.add(0.5)).sub(0.5).div(max(rise, 0.15));   // −½ … ½ of a lane; metres from the nearest lane's edge
      // Two tracks polished paler by tyres, a darker drip line between them, blotched where cars stand.
      const track = smoothstep(0.06, 0.13, abs(mid.sub(0.25))).oneMinus().mul(n9.x.mul(0.5).add(0.75)), drip = smoothstep(0.02, 0.13, mid).oneMinus();
      const blot = smoothstep(0.08, 0.4, n1.x.add(n3.y.mul(0.5)));
      wear = track.mul(0.17).sub(drip.mul(blot.mul(0.2).add(0.09))).mul(inLane).add(1);
      tarRough = tarRough.sub(track.mul(inLane).mul(0.1)).sub(drip.mul(blot).mul(inLane).mul(0.12));
      rut = track.mul(inLane);
      // The joint where one lane's asphalt was laid against the next, poured with bitumen here and there, wandering a little.
      const seam = line(edge.add(n1.y.mul(0.07)).add(n04.y.mul(0.03)), 0.022).mul(smoothstep(-0.15, 0.1, n9.y)).mul(inLane);
      wear = wear.mul(seam.mul(0.5).oneMinus());
      tarRough = tarRough.sub(seam.mul(0.3));
      // Patches: about one to every 30 m of lane, newer and darker or old and bleached, each with a sealed edge. In a lane they
      // lie along it; in a junction (no lanes there) along the city's streets.
      const Kc = Math.cos(GRID), Ks = Math.sin(GRID), gE = stE.a.sub(streetsT.sample(puv.sub(vec2(2 * tx, 0))).a), gS = stS.a.sub(streetsT.sample(puv.sub(vec2(0, 2 * tz))).a);
      // (The lane's own direction, over 3 m, in 10° steps from the city's, so it holds still along a street.)
      const turn = atan(gE.negate(), gS).sub(GRID).div(Math.PI / 18), step10 = round(turn), dir = step10.mul(Math.PI / 18).add(GRID), lane = inLane.greaterThan(0.5).and(abs(turn.sub(step10)).lessThan(0.47));
      const none = st.a.lessThan(0.002).and(d.lessThan(-2.2)), LW = 3.3, way = p.x.mul(cos(dir)).add(p.z.mul(sin(dir)));
      const at = lane.select(vec2(across.mul(LW), way), vec2(p.x.mul(Kc).add(p.z.mul(Ks)), p.z.mul(Kc).sub(p.x.mul(Ks)))).toVar();
      const size = lane.select(vec2(1e4, 15), vec2(8, 8)).toVar(), id = floor(at.div(size).add(0.5)).toVar(), q = at.sub(id.mul(size)).toVar();
      const ha = h3(id.add(lane.select(vec2(floor(u).mul(7), floor(st.b.mul(255).add(0.5)).add(300)), vec2(900, 40)))).toVar(), hb = fract(ha.mul(vec3(37.3, 57.7, 91.1))).toVar();
      // Half its width and half its length: a square round a pit, a trench along or across the lane, or the whole lane relaid.
      const kind = hb.x, half = select(kind.lessThan(0.38), vec2(hb.y.mul(0.4).add(0.5), hb.z.mul(0.8).add(0.6)), select(kind.lessThan(0.62), vec2(hb.y.mul(0.12).add(0.26), hb.z.mul(2.5).add(3)),
        select(kind.lessThan(0.86), vec2(LW / 2, hb.z.mul(0.25).add(0.3)), vec2(LW / 2, hb.z.mul(2.5).add(3.5))))).toVar();
      const room = lane.select(vec2(LW / 2, 7), vec2(3.6, 3.6)).sub(half).max(0), off = q.sub(room.mul(ha.yz.mul(2).sub(1))).abs().sub(half);
      const pd = max(off.x, off.y).add(n1.x.mul(0.03)).add(n04.x.mul(0.02)).toVar(), has = ha.x.lessThan(0.46).and(lane.or(none)).select(onTar, float(0)).toVar();
      const aP = max(fwM.mul(0.6), 0.015), inP = smoothstep(aP.negate(), aP, pd).oneMinus().mul(has), old = ha.y.lessThan(0.35).select(1, 0);
      wear = mix(wear, mix(float(0.74), float(1.16), old).mul(wear.mul(0.5).add(0.5)), inP).mul(line(pd, 0.028).mul(has).mul(mix(float(0.42), float(0.3), old)).oneMinus());
    }
    tar = mix(tar.mul(wear), color("#6d6c68"), smoothstep(-1.4, -0.45, d).mul(LOW ? 0.35 : n3.x.mul(0.3).add(0.3)));
    if (!LOW) tar = tar.mul(line(d.add(0.45), 0.015).mul(0.5).oneMinus());                    // where the asphalt meets the channel
    col = mix(col, tar, onTar);
    lay(onTar, 0, 0, 1, 0);
    // (Nor is paving steeper than about one in two and a half: the mounds left where the 2019 survey caught Queen's Wharf half built were paved dunes.)
    const soil = bank.add(smoothstep(0.85, 0.94, normalWorldGeometry.y).oneMinus().mul(smoothstep(0.02, 0.2, urb.g).oneMinus()).mul(wPave.clamp(0, 1))).min(1).toVar();
    col = mix(col, mix(color("#5f5a3c"), color("#7a7455"), n9.x.mul(0.5).add(n3.y.mul(0.35)).add(0.5).clamp(0, 1)).mul(grain.mul(0.1).add(1)), soil);
    lay(soil, 0, 0, 0, 1);
    rough = mix(rough, tarRough, onTar);
    if (!LOW) {
      // Along the foot of a building's wall the paving is darker: dust, splashes, what is never swept or trodden off.
      const wd = st.a.mul(255 / 250 * 4).add(n1.x.mul(0.12)).add(n04.x.mul(0.05)), behind = smoothstep(2.3, 2.8, d);
      const grime = smoothstep(0.0, 0.7, wd).oneMinus().mul(0.2).add(smoothstep(0.02, 0.14, wd).oneMinus().mul(0.28)).mul(behind).mul(wPave);
      col = col.mul(mix(vec3(1), vec3(0.62, 0.58, 0.52), grime.mul(1.6).min(1)));
    }
  }
  // Aerial photo drape (CBD, Settings): replaces the painted ground, under the levees.
  if (photo) col = mix(col, texture(photo, puv).rgb, uPhoto);
  // Detail by surface within about 35 m of the camera (not over the photo, whose own grain is the detail).
  const wk = photo ? uPhoto.oneMinus() : float(1);
  col = col.mul(groundDetail({
    p, up: cover ? normalWorldGeometry : null, d: kerbD, ang, calm, noise: { n9, n3, n1, n04, n01, n17 }, fw: fwM, low: LOW, lawn: lawnD, fp: footD,
    // The places' paving (malls, squares, parks) from the land cover map's G off the lawn: no new texture.
    place: cover ? { tex: coverT, span: [S.NX * S.DX, S.NY * S.DX], size: [cover.image?.width || S.NX * S.DX, cover.image?.height || S.NY * S.DX] } : null,
    w: { grass: wGrass.mul(wk), pave: (slabK ? wPave.mul(slabK) : wPave).mul(wk), tar: wTar.mul(wk), under: wUnder.mul(wk), rock: cover ? wRock.mul(wk) : null, cliff, mud: cover ? wMud.mul(wk) : null },
  }));
  // The street look: asphalt and concrete from photographs (look/materials.js), the road in a neutral grey (the
  // drawn one is blue-grey, and under a blue sky read as navy).
  let photo3 = null;
  if (LOOK) {
    const kT = wTar.clamp(0, 1).toVar(), kP = wPave.clamp(0, 1).toVar(), near3 = smoothstep(70, 140, camD).oneMinus();
    // (The photograph's own cracks only in clusters a few metres across, on old stretches: over whole streets the same crossed
    // cracks came round every few metres.)
    const cracked = smoothstep(0.36, 0.6, n9.x.add(n140.x.mul(0.4)));
    photo3 = photoSurface({ uv: vec2(p.x, p.z.negate()), layer: select(kT.greaterThan(kP), float(LAYER.asphalt), float(LAYER.concrete)), k: uLook.mul(near3).mul(max(kT, kP.mul(0.8))), ground: true,
      cracks: cracked.mul(0.5) });
    const grey = col.dot(vec3(0.2126, 0.7152, 0.0722)), tone3 = max(photo3.tone, vec3(mix(float(0), mix(float(0.88), float(0.7), cracked), kT)));
    col = mix(col, vec3(1.56, 1.45, 1.26).mul(grey), kT.mul(uLook)).mul(mix(vec3(1), tone3, mix(float(0.55), float(1), kT)));
    rough = mix(rough, photo3.rough.max(0.55), photo3.k.mul(0.7));
  }
  // House pads and user-built levees (contour brown).
  col = mix(col, color("#b9b2a2"), smoothstep(0.55, 0.75, cell.a));
  col = mix(col, color("#a8551b").mul(fine.mul(0.08).add(1)), smoothstep(0.3, 0.6, cell.b));

  // Ground just above the water's edge is wet: darker and glossier for a few centimetres up the bank, so the
  // flood's edge reads as water soaking into the street rather than a sheet laid on it.
  const over = elev.sub(surfaceAt(p));
  const wet = smoothstep(0.0, 0.15, over).oneMinus();
  col = col.mul(wet.mul(0.4).oneMinus());

  // Ground the flood has been over (field.js wetAt: wet while water stands, drying over a few hours after it
  // leaves) and ground in the rain: darker, as soaked paving is, under a film of water that mirrors the sky and, walking,
  // the street (the reflection probe, below), most where you look along it, with lamps and lit windows in it after dark.
  // Puddles stand where the ground dips (the model's own ground, kindData), in the tyre tracks and along the channel, near
  // mirrors, more of them the wetter it is. Grass takes less of it. Not under the aerial photo.
  // (Not the rain's under an awning or a bridge: dry paving, with a ragged edge where the drips and the wind reach.)
  const wa = wetAt(p, vec2(fine, fine.mul(-0.7)).mul(0.9), shelterAt(p.xz, fine).oneMinus()), noPhoto = photo ? uPhoto.oneMinus() : float(1);
  // How wet the ground's surface runs: fully in rain, after dark (its lamps in it) and where the flood has stood; at the edge of water still
  // rising over dry paving it is only damp, darker but dull. As glossy as the rest, that edge, metres wide on flat ground, was an ice-blue
  // rim of sky brighter than the water beside it.
  const running = LOW ? float(1) : max(max(uRainWet, uNight), smoothstep(0.02, 0.2, wa.peak).mul(0.6)).toVar();
  rough = mix(rough, mix(mix(float(0.75), float(0.3), running), float(0.8), wGrass.add(wUnder).clamp(0, 1)), wet);   // (soaked turf stays dull: at 0.3 a lawn beside water was a grey mirror)
  // What turns glossy: paving and asphalt; a mud bank a little. Soil and litter under trees soak it up as a lawn does (they counted as
  // paving once, and the Gardens' lawns turned to grey mirrors in the rain), but darken as soil does (`bare`).
  const bare = float(1).sub(wGrass).mul(noPhoto).toVar(), hard = bare.sub(wUnder.mul(0.93).add(wMud.mul(0.8)).mul(noPhoto)).max(0).toVar();
  const holds = bare.sub(wUnder.mul(0.9).add(wMud.mul(0.8)).mul(noPhoto)).max(0);     // where puddles stand: hardly on soil, or a whole hollow in a lawn went silver
  const left = smoothstep(0.0, 0.15, over);                 // under the water itself it doesn't matter
  const wetK = wa.wet.mul(left).toVar();
  const hollow = urb.b.mul(0.6).add(rut.mul(0.12)).add(gutter.mul(0.3)).add(n9.x.mul(0.3)).add(n3.x.mul(0.3)).add(n1.x.mul(0.16)).add(n04.x.mul(0.05)).add(wPave.mul(0.08)).toVar();
  const film = LOW ? float(0.5) : n3.y.mul(0.5).add(n1.y.mul(0.35)).add(0.5).clamp(0, 1);
  const fill = mix(float(1.1), float(0.4), smoothstep(0.3, 1, wa.wet)), pud0 = smoothstep(fill, fill.add(LOW ? 0.16 : mix(float(0.025), float(0.07), smoothstep(6, 40, cameraPosition.sub(p).length()))), hollow).mul(holds).mul(uUrban).mul(left);
  const damp = smoothstep(fill.sub(0.3), fill, hollow).mul(wetK);          // the soaked ground round a puddle
  // (Pale paving darkens most: water fills the pores that made it pale. Asphalt was dark already.)
  col = col.mul(wetK.mul(wPave.clamp(0, 1).mul(0.2).add(0.38).mul(bare).add(wGrass.mul(0.15))).oneMinus()).mul(damp.mul(bare).mul(0.24).oneMinus());
  rough = mix(rough, mix(rough, LOW ? float(0.42) : mix(mix(float(0.7), float(0.38), running), float(0.1), film.mul(0.65).add(damp.mul(0.35)).mul(running)), hard), wetK);
  // Silt: where the water stood (from 1 cm deep at its deepest), once it has gone. A thin film with a clear edge at the
  // highest line the water reached, thicker the deeper it stood and in the hollows: dark and shining at first, then drying in
  // patches, the thin places first, to a pale, dull dust within the day, the paving showing through. Along the edge a broken
  // line of what floated: leaves, twigs, scraps, laid as a distance from the edge in metres (the signed deepest water over
  // the ground's slope there, the water having stood level), so it keeps its width at any slope; from the map it goes, or it read as an inked outline.
  // Drawn for the look: the model knows where, how deep and until when the water stood, not what it left or how fast it dries.
  const hours = wa.age.mul(48), lump = LOW ? fine.mul(0.35).add(0.5) : n3.x.mul(0.4).add(n1.x.mul(0.25)).add(0.5);
  const thick = smoothstep(0.0, 0.6, wa.silt).mul(0.55).add(lump.mul(0.45)).clamp(0, 1);
  const laid = noPhoto.mul(left).mul(mix(float(1), float(0.6), wGrass));
  const silt0 = smoothstep(0.0, 0.008, wa.peak).mul(0.62).add(smoothstep(0.008, 0.14, wa.peak).mul(0.38)).mul(laid);
  const dried = smoothstep(0.5, 6.5, hours.add(lump.mul(-3)).add(thick.mul(-2)).add(2.6)).toVar();
  // Cars wear it off the wheel tracks as it dries, and push it into the gutter.
  const siltK = (LOW ? silt0 : silt0.mul(rut.mul(smoothstep(0.15, 0.6, dried)).mul(n1.x.mul(0.3).add(0.72)).clamp(0, 0.85).oneMinus())).toVar();
  const swirl = LOW ? float(0) : n04.x.mul(0.5).add(n1.y.mul(0.6));
  // Where it lies thick it cracks as it dries: plates about 12 cm across, in patches, their edges bent by two of the noises.
  const cq = p.xz.div(0.125).add(n04.mul(0.95)).add(n01.mul(0.3)), cu = fract(cq.x.add(floor(cq.y).mul(0.37))), cv = fract(cq.y);
  const crack = LOW ? float(0) : smoothstep(0.001, 0.0055, min(min(cu, cu.oneMinus()), min(cv, cv.oneMinus())).mul(0.125)).oneMinus().mul(smoothstep(-0.12, 0.25, n1.x.add(n04.y.mul(0.4)))).mul(smoothstep(0.5, 0.85, dried)).mul(smoothstep(0.42, 0.62, thick)).mul(smoothstep(0.004, 0.012, fwM).oneMinus()).mul(bare);
  const mudCol = mix(mix(color("#4b3d2b"), color("#7a6950"), smoothstep(0.0, 0.5, dried)), color("#a8926c"), smoothstep(0.45, 1.0, dried)).mul(swirl.mul(LOW ? 0.16 : 0.3).add(1)).mul(crack.mul(0.36).oneMinus());
  col = mix(col, mudCol, siltK.mul(LOW ? mix(thick.mul(0.3).add(0.62), thick.mul(0.6).add(0.34).add(swirl.mul(0.16)), dried)
    : mix(thick.mul(0.5).add(0.5), smoothstep(0.12, 0.72, thick.add(swirl.mul(0.22))).mul(0.78).add(0.14), dried)).clamp(0, 0.92));
  const mudWet = siltK.mul(dried.oneMinus()).toVar();
  const turf = wGrass.add(wUnder).add(wMud.mul(0.6)).clamp(0, 1).toVar();       // mud among grass: its blades break the mirror up
  rough = mix(rough, mix(mix(mix(float(0.24), float(0.55), lump), float(0.74), turf), float(0.95), dried), siltK);   // wet: glossy in the hollows, duller on the ridges
  const slope = normalWorldGeometry.xz.length().div(normalWorldGeometry.y.max(0.2)).max(0.012);
  const bits = LOW ? n04 : lumps(21, 1.9), edgeM = wa.peak.div(slope).add(0.08).add((LOW ? fine : n1.y).mul(0.14)).add(n04.x.mul(0.06)).add(bits.y.mul(0.04));   // m from the band's middle
  const scraps = LOW ? fine.mul(0.5).add(0.4) : smoothstep(0.08, 0.34, bits.x.mul(0.75).add(n01.x.mul(0.45)).add(n04.y.mul(0.5))).add(smoothstep(0.0, 0.05, abs(edgeM)).oneMinus().mul(0.22)).min(1);
  const tide = smoothstep(0.03, 0.15, abs(edgeM)).oneMinus().mul(scraps).mul(smoothstep(0.08, 0.3, over)).mul(noPhoto).mul(smoothstep(0.015, 0.07, fwM).oneMinus()).mul(smoothstep(0.14, 0.3, slope).oneMinus()).toVar();   // (not on steep ground: the 5 m cells don't follow it, and the line smeared over metres)
  col = mix(col, LOW ? color("#352d22") : mix(color("#30281d"), color("#5a4c37"), n04.x.add(0.5).clamp(0, 1)), tide.mul(0.8));
  rough = mix(rough, float(0.85), tide);
  // While the mud is wet, water stands in its hollows: still, dark mirrors of the sky and the street.
  const pudM = smoothstep(0.22, 0.3, hollow).mul(smoothstep(0.35, 0.75, mudWet)).mul(uUrban).mul(turf.mul(-0.85).add(1)).toVar();
  const pud = pud0.max(pudM).toVar();
  // Under standing water paving loses its warmth as well as some light.
  col = LOW ? col.mul(pud.mul(0.16).oneMinus()) : mix(col, vec3(col.dot(vec3(0.2126, 0.7152, 0.0722))).mul(0.7), pud.mul(0.4));
  rough = mix(rough, float(0.06), pud);
  // How much of the street the ground mirrors (the reflection probe, walking): puddles most; the film on wet paving only where
  // you look along it (straight down it would wash the paving out to a pale blue instead of darkening it).
  const along = LOW ? float(0) : cameraPosition.sub(p).normalize().y.abs().oneMinus().pow(3);
  // (By day the probe's picture in a puddle keeps a fifth of its colour, `grey` below: it is blurred, and near things in it, brick walls or
  // the Arbour's flowers, lay on the paving as brown and red stains.)
  const shine = pud.mul(0.85).add(mudWet.mul(turf.mul(-0.2).add(0.25))).add(wetK.mul(hard).mul(film.mul(0.45).add(0.1)).mul(along).mul(running)).min(0.9);
  // After dark, pale paving is toned down: lit by the dusk's moonlight and the lamps and shops, the city's pale
  // stone and concrete (Queen Street Mall's setts most) read as a lit tan sheet. Brightness over 0.1 (linear) is
  // compressed (pale paving at 0.43 to about 0.2), hard ground only, so asphalt, grass and mud hardly change;
  // × uNight, so the day is as before.
  const lumC = col.dot(vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, col.div(lumC.sub(0.1).max(0).mul(3.5).add(1)), uNight.mul(bare));
  // Lawns by moonlight lose most of their green, as eyes do: at full colour they glowed like a lit pitch.
  col = mix(col, vec3(1.02, 1, 0.78).mul(lumC).mul(0.82), uNight.mul(wGrass).mul(0.55));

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
  const glossy = wetK.mul(hard).mul(film.mul(0.75).add(0.15)).add(pud).add(mudWet.mul(turf.mul(-0.45).add(0.6))).min(1);
  // Behind a branch on the night uniform (uniform control flow, so texture sampling is allowed in it): by day the
  // ground skips it, which kept the map view's frame time at its old cost.
  // The stone's grain breaks a streak up: bright on the wet high spots, gone in the pores. Whole again in a puddle.
  const grit = LOW ? float(1) : smoothstep(-0.3, 0.42, n01.x.mul(0.75).add(n04.x.mul(0.6)).add(n1.y.mul(0.35))).mul(1.35).add(0.12);
  const refl = quality === "low" ? vec3(0) : Fn(() => {
    const r = vec3(0).toVar();
    If(uNight.greaterThan(0.01), () => { r.assign(nightReflect(mix(float(0.14), float(0.04), pud), normalWorld, mix(grit, float(1), pud)).mul(glossy)); });
    return r;
  })();
  // The light is taken by the ground's colour softly compressed (c / (1 + 1.6 c)), with a floor so dark asphalt still
  // shows its pool, and the light itself compressed where pools overlap: taken straight, pale paving under a lamp
  // took almost half its colour again as glow and read as snow, and a floor of 0.2 turned asphalt tan.
  const take = (lo) => max(col.div(col.mul(1.6).add(1)), vec3(lo));
  const soft = (x) => x.div(x.mul(0.7).add(1));
  // By day, where the probe isn't there to mirror the street (uOn is 0), a puddle mirrors the low sky, as strongly as water does at the
  // angle it is seen from (Fresnel): bright ahead of you, dark at your feet. Laid over the probe's picture it read as frost.
  const mirror = LOW ? vec3(0) : color(uHaze).mul(cameraPosition.sub(p).normalize().y.abs().oneMinus().pow(5).mul(0.98).add(0.02)).mul(pud).mul(shelterAt(p.xz, fine).oneMinus()).mul(0.46).mul(uNight.oneMinus()).mul(uOn.oneMinus());
  m.emissiveNode = take(0.06).mul(vec3(1, 0.86, 0.68)).mul(soft(nl.shop).mul(SHOP_GAIN))
    .add(take(0.11).mul(lampRGB(1, 0.76, 0.5)).mul(soft(nl.lamp).mul(LAMP_GAIN)))
    .add(take(0.11).mul(signalGlowAt(p.xz)).mul(glossy.mul(0.4).add(0.7)))
    .add(refl).mul(uNight).add(mirror);
  // From the map the moon mirrored in wet paving burnt white over whole blocks: seen from far off it is a rougher surface, and a sheen.
  m.roughnessNode = mix(rough, rough.max(0.64), uNight.mul(smoothstep(80, 220, camD)));
  if (photo3) {                             // the surface's own slope, less where water lies on it
    const s = photo3.n.mul(pud.oneMinus()).mul(wetK.mul(-0.35).add(1)).mul(0.7).add(raindrops(p, pud, camD));
    m.normalNode = transformNormalToView(normalWorldGeometry.add(vec3(s.x, 0, s.y.negate())).normalize());
  }
  // Walking, wet ground mirrors the street from the reflection probe (probe.js), as glass does; dry ground keeps
  // the sky's environment.
  reflectGlass(m, shine, { grey: pud.mul(uNight.oneMinus()).mul(0.8) });
  m.userData.photo = photo; m.userData.cover = cover; m.userData.streets = streets;
  if (!LOW && streetsT) wearNodes(streetsT);
  m.metalnessNode = float(0);
  return m;
}

// Rain falling in the puddles near the viewer: a ring spreading in some half-metre squares each second, as a slope.
function raindrops(p, pud, camD) {
  return Fn(() => {
    const out = vec2(0).toVar();
    If(pud.greaterThan(0.02).and(uRain.greaterThan(0.01)).and(camD.lessThan(22)), () => {
      const q = p.xz.div(0.45), id = floor(q), r = h3(id), beat = time.mul(1.3).add(r.x), now = h3(id.add(floor(beat).mul(7))), ph = fract(beat);
      const dv = fract(q).sub(now.xy.mul(0.4).add(0.3)), l = max(length(dv), 0.001);
      const ring = smoothstep(0.0, 0.07, abs(l.sub(ph.mul(0.42)))).oneMinus().mul(ph.oneMinus()).mul(now.z.lessThan(uRain.mul(0.8).add(0.1)).select(1, 0));
      out.assign(dv.div(l).mul(ring).mul(pud).mul(smoothstep(10, 22, camD).oneMinus()).mul(0.22));
    });
    return out;
  })();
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

export const buildGround = (...a) => whole(groundPieces(...a));
export function* groundPieces(scene, { photo: photoUrl = null, landcover: coverUrl = null, streets: streetsUrl = null } = {}) {
  if (mesh) { scene.remove(drawn); drawn.children.forEach(c => c.geometry.dispose()); mesh.geometry.dispose(); mesh.material.dispose(); }
  kindTex?.dispose();
  kindTex = new THREE.DataTexture(kindData(), S.NX, kindRows(), THREE.RGBAFormat);
  kindTex.magFilter = kindTex.minFilter = THREE.LinearFilter;
  kindTex.needsUpdate = true;

  const vx = (S.NX - 1) * SUB + 1, vz = (S.NY - 1) * SUB + 1;
  // Phones (the low tier) keep no index for the whole grid: it was 16 MB on the CPU for picking, and phones pick by
  // marching over the height grid instead (world/index.js); their normals come from the grid itself (gridNormals).
  const low = quality === "low";
  const pos = new Float32Array(vx * vz * 3), idx = new Uint32Array(low ? 0 : (vx - 1) * (vz - 1) * 6);
  for (let b = 0; b < vz; b++, yield) for (let a = 0; a < vx; a++) {
    const o = (b * vx + a) * 3;
    pos[o] = cellX(a / SUB); pos[o + 2] = cellZ(b / SUB); pos[o + 1] = meshGround(pos[o], pos[o + 2]);
  }
  if (!low) for (let b = 0, k = 0; b < vz - 1; b++, yield) for (let a = 0; a < vx - 1; a++, k += 6) {
    const p0 = b * vx + a, p1 = p0 + 1, p2 = p0 + vx, p3 = p2 + 1;
    idx[k] = p0; idx[k + 1] = p2; idx[k + 2] = p1; idx[k + 3] = p1; idx[k + 4] = p2; idx[k + 5] = p3;
  }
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
  yield; drawn = chunkMeshes(gridChunks(vx, vz, k => pos[3 * k + 1]), vx, { position: g.attributes.position, normal: g.attributes.normal }, null);
  drawn.name = "ground";
  for (const c of drawn.children) {
    Object.defineProperty(c, "material", { get: () => mesh.material, set() {}, configurable: true });
    c.receiveShadow = c.castShadow = true;
  }
  mesh.receiveShadow = mesh.castShadow = true;
  scene.add(drawn);
  yield; settleGround(); yield;
  releaseLater(drawn.children[0]?.geometry, ["position", "normal"]);   // phones: the chunks' 20 MB index, once uploaded
  return mesh;
}

// Heights and kinds changed (levee edits, exaggeration): rewrite vertex heights and the kind texture.
export function refreshGround() {
  const a = mesh.geometry.attributes.position.array;
  for (let o = 0; o < a.length; o += 3) a[o + 1] = meshGround(a[o], a[o + 2]);
  settleGround();
}
function settleGround() {   // the normals, the drawn chunks and the kinds, once the heights are in
  const p = mesh.geometry.attributes.position, a = p.array;
  p.needsUpdate = true;
  gridNormals(a, mesh.geometry.attributes.normal, vxN, vzN);
  mesh.geometry.computeBoundingSphere();
  fitChunks(drawn, vxN);
  kindData();
  kindTex.needsUpdate = true;
  uVex.value = W.vex;
}

// Normals for the grid as three's computeVertexNormals gives them for its triangles (each quad p0 p2 p1, p1 p2 p3;
// unnormalised face normals summed at each corner, then normalised: the same to the last bit), without an index and in under half the time.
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
