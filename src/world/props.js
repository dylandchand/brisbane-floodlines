// Props: trees, street lights and parked cars. All decorative: none of them affects the flow model.
// Trees are placed on a jittered grid and chosen by where they land: street verges, back yards,
// bushland on the hills, mangroves on the river banks. Each tree is drawn by trees.js (trunk, limbs, leaf clumps), instanced.
import * as THREE from "three/webgpu";
import { muddy } from "./highwater.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { quality } from "../render/engine.js";
import { S, KIND } from "../sim/solver.js";
import { standAt, kerbAt } from "./kerb.js";
import { inGrove, groveClumps } from "./bamboo.js";
import { W, cellX, cellZ, groundAt, slopeAt, kindAt, sampleCells, groundCell, rng, pickFrom, tileSpan, inTile, inRamp } from "./layout.js";
import { carSpots, occupied } from "./houses.js";
import { city } from "./city.js";
import { southbankKeepsTree } from "./southbank.js";
import { vehiclePieces } from "./vehicles.js";
import { deckOver, pavedGap } from "./bridges.js"; import { deckTopsAt } from "../camera/decks.js";
import { underPassage } from "./passages.js";
import { indoors, underRoof } from "./indoors.js";
import { treeMaker, drawnRadius, figTrunk, FIG_FOOT } from "./trees.js";
import { hideBeyond, forgetFar, SMALL } from "./farview.js";
import { vec3, float, mix, positionWorld } from "three/tsl";
import { lampOn, lampRGB } from "./nightlight.js";
import { uNight } from "../render/sky.js";
import { whole } from "./pace.js";

const C = s => new THREE.Color(s);
const LEAN = 0.14;                                    // the most a moved trunk leans: 8°
let group, trees = null;
// Each frame, with the camera's position: near trees get their leaf clumps (trees.js).
export const updateTrees = (p, settled) => trees?.update(p, settled);
// How many surveyed crowns took each form, for console checks.
export const treeForms = { counts: null };
// For console checks: crowns lifted over streets, the clump and card counts near the camera (trees.js).
export const treeState = () => trees?.state?.();
export const treeFeet = () => trees?.feet?.() || [];     // every trunk and its roots, for the scan (tools/walker/scan.mjs)
export const treesNear = (x, z, r) => trees?.near?.(x, z, r);

// How far a crown centred at (cx, cz), radius R, of a tree H m tall must clear the ground: 4.65 m over the trunk's foot
// where any of it hangs over a carriageway (4.5 m for trucks, plus the kerb), 3 m over a footpath (within 6 m behind a
// kerb), else head height, as park trees are pruned, so nobody stands with their head in the leaves. A tree under BUSH m
// keeps its leaves to the ground, as a big shrub does, and is walked round (obstacles).
const HEAD = 2.4, BUSH = 4.2;
function crownClear(cx, cz, R, H) {
  let foot = false;
  for (let k = 0; k <= 8; k++) {
    const a = k * Math.PI / 4, rr = k === 8 ? 0 : R * 0.85, d = kerbAt(cx + Math.cos(a) * rr, cz + Math.sin(a) * rr);
    if (d == null) return H < BUSH ? 0 : HEAD;
    if (d < -0.2) return 4.65;
    if (d < 6) foot = true;
  }
  return foot ? 3 : H < BUSH ? 0 : HEAD;
}

// A big fig by a street. The survey put every trunk it moved off the road 0.7 m behind the kerb, which a fig's foot, up to 2 m out, covers:
// it steps back as far as its foot needs (2 m at most, not into a building or nearer another kerb), and where there isn't the room its
// trunk is drawn slimmer. Its roots keep behind the kerb too (rootRoom, trees.js).
const KERB_TOP = 0.2;
function standBack(x, z, need, rT) {
  let k = kerbAt(x, z);
  if (k === null || k < -0.8) return { x, z, k: Infinity };
  for (let i = 0; i < 8 && k < need; i++) {
    const gx = kerbAt(x + 1, z) - kerbAt(x - 1, z), gz = kerbAt(x, z + 1) - kerbAt(x, z - 1), l = Math.hypot(gx, gz); if (l < 0.3) break;
    const nx = x + gx / l * 0.25, nz = z + gz / l * 0.25, nk = kerbAt(nx, nz);
    if (!(nk > k) || indoors(city.data.buildings, nx + gx / l * rT + city.data.meta.width / 2, nz + gz / l * rT + city.data.meta.height / 2, 0)) break;
    x = nx; z = nz; k = nk;
  }
  return { x, z, k };
}
function standFig(x, z, H) {
  const rT = figTrunk(H), p = standBack(x, z, rT * FIG_FOOT + KERB_TOP, rT);
  return { x: p.x, z: p.z, stem: Math.min(rT, Math.max(0.3, (p.k - KERB_TOP) / FIG_FOOT)) };
}
function rootRoom(x, z, dx, dz, L, r) {
  let y = standAt(x, z);
  for (let s = 0.4; s < L + 0.2; s += 0.2) { const px = x + dx * Math.min(s, L), pz = z + dz * Math.min(s, L), k = kerbAt(px, pz), was = y; y = standAt(px, pz); if (Math.abs(y - was) > 0.6) return Math.max(0, s - 0.3); /* (a wall) */ if (k !== null && k > -0.8 && k < KERB_TOP + r * (1 - 0.5 * s / L)) return Math.max(0, s - 0.2); }
  return L;
}

// Crowns in foliage colours. A crown's colour comes from the photo where it was surveyed, and the photo sees what lies
// under a thin crown (a red roof, a blue pool) or a flowering tree; nothing names the species, so none is drawn in
// flower: a hue outside yellow-green to blue-green (58–108°) moves to the nearest end of that range, loses most of its
// saturation and is pulled toward the form's own leaf colour, the farther out the more. Every crown keeps its
// saturation between 0.2 and 0.36 and its lightness between 0.2 and 0.42 (sRGB), so none is lime or near black, and
// none so grey that the blue sky's light turns it teal.
const HUE = [0.16, 0.3], hsl = {};
function foliageColour(c, leaf) {
  c.getHSL(hsl, THREE.SRGBColorSpace);
  let { h, s, l } = hsl, t = 0;
  if (h < HUE[0] || h > HUE[1]) {
    const toLo = (HUE[0] - h + 1) % 1, toHi = (h - HUE[1] + 1) % 1;   // round the colour wheel to either end
    t = Math.min(1, Math.min(toLo, toHi) / 0.08);
    h = toLo < toHi ? HUE[0] : HUE[1];
  }
  c.setHSL(h, Math.min(0.36, Math.max(0.2, s * (1 - 0.6 * t))), Math.min(0.42, Math.max(0.2, l)), THREE.SRGBColorSpace);
  if (t > 0) c.lerp(leaf, 0.7 * t);
  return c;
}

// type: height range, canopy radius, vertical squash, canopy colours, blob count
const TREES = {
  eucalypt: { h: [10, 17], r: [3.4, 5], sy: 0.75, cols: ["#5f7a48", "#738a5c", "#566f43", "#7d8f62"], blobs: 2, trunk: "#b9ad98" },
  jacaranda: { h: [7, 10], r: [3.4, 4.8], sy: 0.62, cols: ["#8573b0", "#9282bd", "#76689c", "#58753a", "#58753a"], blobs: 1, trunk: "#5b4a3c" },
  poinciana: { h: [6, 8], r: [4.4, 6], sy: 0.42, cols: ["#c8472e", "#d25a36", "#b8432b", "#55733a", "#55733a"], blobs: 1, trunk: "#5b4a3c" },
  mango: { h: [7, 10], r: [3.4, 4.6], sy: 0.92, cols: ["#3d5e2e", "#45683a", "#355427"], blobs: 1, trunk: "#4a3b2f" },
  brushbox: { h: [8, 11], r: [2.4, 3.4], sy: 1.1, cols: ["#4f7436", "#5a7f3d", "#4a6a33"], blobs: 1, trunk: "#6a5848" },
  mangrove: { h: [2, 3.6], r: [1.6, 2.6], sy: 0.6, cols: ["#3f5a3a", "#4a6640", "#36502f"], blobs: 2, trunk: "#4a3b2f" },
};

function inLot(x, z) {
  for (const o of occupied) {
    const dx = x - o.x, dz = z - o.z;
    if (dx * dx + dz * dz > 900) continue;
    const lx = dx * o.cs - dz * o.sn, lz = dx * o.sn + dz * o.cs;
    if (Math.abs(lx) < o.hw && Math.abs(lz) < o.hd) return { lot: o, house: true };
    if (Math.abs(lx - o.dx) < 2.6 && lz > 0 && lz < o.front + 2) return { lot: o, house: true };   // driveway
    if (Math.abs(lx) < 12 && lz > -15 && lz < o.front) return { lot: o, house: false };           // yard
  }
  return null;
}

function chooseTree(x, z, r) {
  if (S.scene === "cbd" && city.data?.survey) return null;   // every tree comes from the aerial photo survey
  const rd = kindAt(x, z, KIND.ROAD), ch = kindAt(x, z, KIND.CHANNEL), elev = sampleCells(x, z, groundCell);
  if (rd > 0.3 || ch > 0.42) return null;
  if (S.scene === "cbd") {                          // parks only; street trees come from the OSM map
    if (kindAt(x, z, KIND.BUILDING) > 0.05) return null;
    const pk = kindAt(x, z, KIND.PARK);
    if (ch > 0.1) return pk > 0.3 && elev < 3 && r() < 0.6 ? "mangrove" : null;
    return pk > 0.6 && r() < 0.3 ? pickFrom(r, ["eucalypt", "poinciana", "jacaranda", "brushbox", "mango", "eucalypt"]) : null;
  }
  if (ch > 0.1) return elev < 4 && r() < 0.75 ? "mangrove" : r() < 0.35 ? "eucalypt" : null;
  const lot = S.houses.length ? inLot(x, z) : null;
  if (lot?.house) return null;
  if (rd > 0.08) return r() < 0.5 ? pickFrom(r, ["jacaranda", "poinciana", "brushbox", "brushbox"]) : null;
  if (lot) return r() < 0.2 ? pickFrom(r, ["mango", "poinciana", "jacaranda", "eucalypt", "mango"]) : null;
  if (S.proc) return elev > 6.5 ? (r() < 0.55 ? "eucalypt" : null) : r() < 0.1 ? pickFrom(r, ["eucalypt", "eucalypt", "mango"]) : null;
  const patch = Math.sin(x * 0.011) * Math.cos(z * 0.013) + Math.sin((x + z) * 0.004);
  return patch > 0.4 && r() < 0.5 ? "eucalypt" : r() < 0.05 ? "eucalypt" : null;
}

// Points every `step` m along a flat x, y polyline: f(x, y, dx, dy) with the unit direction.
function walkLine(p, step, f) {
  let s = typeof step === "function" ? step() / 2 : step / 2, at = 0;
  for (let k = 2; k < p.length; k += 2) {
    const sl = Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
    if (!sl) continue;
    const dx = (p[k] - p[k - 2]) / sl, dy = (p[k + 1] - p[k - 1]) / sl;
    while (s <= at + sl) { const u = (s - at) / sl; f(p[k - 2] + u * (p[k] - p[k - 2]), p[k - 1] + u * (p[k + 1] - p[k - 1]), dx, dy); s += typeof step === "function" ? step() : step; }
    at += sl;
  }
}

export let lamps = [];
// What people on the footpaths walk round (people.js): trunks and lamp poles, [x, z, radius] in world metres.
export let obstacles = [];
const std = (o = {}) => new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, ...o });

function instanced(geometry, material, items, coloured = true) {
  const m = new THREE.InstancedMesh(geometry, material, Math.max(1, items.length));
  m.count = items.length;
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), mat = new THREE.Matrix4();
  items.forEach(([p, rot, s, c], k) => {
    m.setMatrixAt(k, mat.compose(p, typeof rot === "number" ? q.setFromAxisAngle(up, rot) : rot, s));
    if (coloured) m.setColorAt(k, c);
  });
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

export const buildProps = (...a) => whole(propPieces(...a));
export function* propPieces(scene, density = 1) {
  forgetFar(o => o.userData.far === "props");
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); }
  group = new THREE.Group();
  obstacles = [];
  const v = (x, y, z) => new THREE.Vector3(x, y, z), r = rng(424242);

  // ---------- trees ----------
  trees = treeMaker(density < 1);
  const step = 6.5 / Math.sqrt(density), half = tileSpan() / 2 - 4;
  const treeSpots = [], cbdLights = [], surveyed = [];
  for (let z = -half; z < half; z += step, yield) for (let x = -half; x < half; x += step) {
    const px = x + (r() - 0.5) * step * 0.85, pz = z + (r() - 0.5) * step * 0.85;
    const type = chooseTree(px, pz, r);
    if (type) treeSpots.push([px, pz, type]);
  }
  // Mapped street trees on the CBD (OpenStreetMap natural=tree), in local metres from the tile's NW corner.
  if (S.scene === "cbd" && city.data) {
    const { width, height } = city.data.meta;
    const survey = city.data.survey?.trees;
    // Crowns found in the 2022 aerial photo (tools/cbd/survey.mjs): position, crown radius and colour. On the
    // low tier, small crowns are thinned. OSM trees are kept only where no crown was found within 5 m (shade).
    // The last ones, from `shade` on, are crowns the towers' shade hid from the photo and the 2019 LiDAR measured (tools/cbd/shadetrees.mjs):
    // drawn from random streams of their own, so no other tree changes, and they take the place of an OSM tree beside them.
    const near = new Set(), lit = city.data.survey?.shade ?? Infinity, hid = new Set(), rs = rng(6283); let nth = 0;
    // A crown over a street has its trunk moved to the footpath (tools/cbd/trees.mjs: eighth and ninth entries).
    if (survey) for (let [x, y, rad, cr, cg, cb, th, tx, ty, fm = 0] of survey) { yield;
      tx ??= x; ty ??= y; const shaded = nth++ >= lit;
      (shaded ? hid : near).add(`${Math.round(x / 5)},${Math.round(y / 5)}`);
      if (density < 1 && rad < 3 && (shaded ? rs() : r()) > density) continue;
      if (!southbankKeepsTree(x, y, tx, ty, rad, [cr, cg, cb])) continue;   // South Bank's lagoon, Arbour and Wheel (southbank.js)
      if (inTile(x - width / 2, y - height / 2, 1)) surveyed.push([x - width / 2, y - height / 2, rad, cr, cg, cb, th, tx - width / 2, ty - height / 2, fm, shaded]);
    }
    const covered = (x, y, near_ = near) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near_.has(`${Math.round(x / 5) + a},${Math.round(y / 5) + b}`)) return true; return false; };
    // Not on the river: OSM maps trees on the Queen's Wharf riverwalk, which the ground doesn't carry (the LiDAR saw
    // water there), so they stood on the river bed with only their crowns, often jacaranda purple, above the water.
    for (const [x, y] of city.data.features.trees) if ((!survey || !covered(x, y)) && inTile(x - width / 2, y - height / 2, 1) && kindAt(x - width / 2, y - height / 2, KIND.CHANNEL) < 0.5 && southbankKeepsTree(x, y)) treeSpots.push([x - width / 2, y - height / 2, pickFrom(r, ["brushbox", "jacaranda", "poinciana", "brushbox", "mango"]), 1, covered(x, y, hid)]);
    // OSM maps few of the CBD's street trees, so plant the footpaths along streets every 10–18 m, keeping
    // clear of mapped trees, buildings, the carriageway and the river. Lights go every 30 m on the kerb side.
    const mapped = new Set(city.data.features.trees.map(([x, y]) => `${Math.round(x / 6)},${Math.round(y / 6)}`));
    const clear = (x, z) => inTile(x, z, 2) && kindAt(x, z, KIND.BUILDING) < 0.05 && kindAt(x, z, KIND.ROAD) < 0.6 && kindAt(x, z, KIND.CHANNEL) < 0.05;
    for (const p of city.data.features.walks || []) { yield;
      if (!survey) walkLine(p, () => 10 + r() * 8, (x, y) => {
        if (r() > 0.6 || mapped.has(`${Math.round(x / 6)},${Math.round(y / 6)}`)) return;
        const px = x - width / 2, pz = y - height / 2;
        if (clear(px, pz)) treeSpots.push([px, pz, pickFrom(r, ["brushbox", "brushbox", "jacaranda", "poinciana", "mango"]), 0.7]);
      });
      walkLine(p, 30, (x, y, dx, dy) => {
        const px = x - width / 2, pz = y - height / 2;
        if (!clear(px, pz)) return;
        // The arm reaches toward whichever side the road is on.
        const side = kindAt(px - dy * 4, pz + dx * 4, KIND.ROAD) >= kindAt(px + dy * 4, pz - dx * 4, KIND.ROAD) ? 1 : -1;
        cbdLights.push([px, pz, -dy * side, dx * side]);
      });
    }
  }
  // A trunk out on the carriageway, away from the kerb: a tree felled for a road since, or one the photo saw over an island the streets don't have.
  const onRoad = (x, z) => { const k = S.scene === "cbd" ? kerbAt(x, z) : null; return k !== null && k < -0.8; };
  // A tree that would come up through a bridge's deck or a ramp: the photo saw its crown beside the deck, or over it from a bank.
  const through = (x, z, y, H) => S.scene === "cbd" && deckTopsAt(x, z).some(d => d.y > y + 0.35 && d.y < y + H);
  for (let [px, pz, type, scale = 1, gone] of treeSpots) { yield;
    if (S.scene === "cbd") ({ x: px, z: pz } = standBack(px, pz, 0.6, 0.3));                 // (a few are mapped on the kerb line itself)
    const T = TREES[type], H = (T.h[0] + r() * (T.h[1] - T.h[0])) * scale, R = (T.r[0] + r() * (T.r[1] - T.r[0])) * scale;
    const y = standAt(px, pz), rot = r() * Math.PI * 2;
    const tint = C(pickFrom(r, T.cols)).offsetHSL(0, 0, (r() - 0.5) * 0.06);
    // On the CBD these are OSM's trees, whose species isn't mapped: foliage, not a made-up jacaranda in flower. (The
    // sample suburb is made up, flowering trees and all.)
    if (S.scene === "cbd") foliageColour(tint, C(T.cols[T.cols.length - 1]));
    if (T.blobs > 1) r();                           // (kept so the draws after it, the sample's cars, don't move)
    const form = T.sy < 0.5 ? "umbrella" : "round";
    if (pavedGap(px, pz) || inRamp(px, pz, 0) < 0.4 || onRoad(px, pz) || through(px, pz, y, H)) continue;
    const out = !!gone || (S.scene === "cbd" && inGrove(px, pz));
    trees.add({ x: px, y, z: pz, lean: rot, H, R, sy: T.sy, cx: px, cz: pz, tint, bark: C(T.trunk), form, minBase: crownClear(px, pz, drawnRadius(form, H, R), H), gone: out });
    if (!out) obstacles.push([px, pz, 0.05 + 0.0085 * H]);
  }
  // Surveyed crowns: height measured by the 2019 LiDAR where it saw the tree (tools/cbd/trees.mjs), else from
  // crown width (urban shade trees run about 2–2.5 times their crown radius plus a clear trunk); colour from the photo lifted out of its own shade and pulled a little toward the
  // palette so the city's trees read as one family. trees.js builds each from a trunk, limbs and leaf clumps.
  const LEAF = C("#5f7f45"), BARK = C("#6f604f"), r2 = rng(5150);
  // The survey names no species (nor does Council publish street trees); tools/cbd/trees.mjs reads each crown's
  // form from its measured shape and what stands round it (a tenth entry: 1 palm, 2 conifer, 3 fig, 4 eucalypt,
  // 5 umbrella, 6 column (a tall narrow broadleaf), else round). Each form pulls the photo's colour a little toward its
  // own foliage and has its own bark.
  const FORM = {
    palm: { leaf: C("#7d9a4a"), bark: C("#7f776a"), mix: 0.35 },
    conifer: { leaf: C("#3f5a3c"), bark: C("#5d5246"), mix: 0.35 },
    fig: { leaf: C("#3e6030"), bark: C("#6f675b"), mix: 0.25 },
    eucalypt: { leaf: C("#76875e"), bark: C("#958b7a"), mix: 0.35 },
    umbrella: { leaf: C("#5f7f45"), bark: BARK, mix: 0 },
    column: { leaf: C("#4d7038"), bark: C("#6a5848"), mix: 0.2 },
    round: { leaf: LEAF, bark: BARK, mix: 0 },
  };
  const FORMS = ["round", "palm", "conifer", "fig", "eucalypt", "umbrella", "column"];
  const lean = new THREE.Quaternion(), spin = new THREE.Quaternion(), axis = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const forms = {}; treeForms.counts = forms;
  const mine = r, mine2 = r2, own = rng(7411);
  for (let [cx, cz, R, cr, cg, cb, th, tx, tz, fm, shaded] of surveyed) { yield;
    const r = shaded ? own : mine, r2 = shaded ? own : mine2;
    const form = FORMS[fm] || "round", H = th ? Math.min(45, Math.max(3, th)) : Math.min(24, Math.max(4.5, 2.2 * R + 2.5));
    let stem;
    if (form === "fig") ({ x: tx, z: tz, stem } = standFig(tx, tz, H)); else ({ x: tx, z: tz } = standBack(tx, tz, 0.6, 0.3));
    const y = standAt(tx, tz), rot = r() * Math.PI * 2;
    const F = FORM[form], sy = form === "umbrella" ? 0.45 : form === "fig" ? 0.6 : 0.72;
    const tint = foliageColour(new THREE.Color().setRGB(cr / 255, cg / 255, cb / 255, THREE.SRGBColorSpace).offsetHSL(0, 0.1, 0.08).lerp(LEAF, 0.15).lerp(F.leaf, F.mix).offsetHSL((r() - 0.5) * 0.03, 0, (r() - 0.5) * 0.08), F.leaf);
    // A trunk moved off the road leans a little toward its crown, as street trees lean toward the light over the
    // road: up to LEAN, half that for figs (palms and conifers stand straight). The photo's crown centre is passed on
    // as it was seen: trees.js sets the crown over the trunk's top and spreads it out on that side, toward where the
    // photo saw it, with limbs reaching into it. (Before, a 12° lean and a crown up to 0.6 of its radius beyond the
    // trunk's top made whole trees lean 15–38° over the road.)
    const dx = cx - tx, dz = cz - tz, off = Math.hypot(dx, dz);
    let q = rot, mx = tx, mz = tz;
    if (off > 0.05 && form !== "palm" && form !== "conifer") {
      const tilt = Math.min(form === "fig" ? LEAN / 2 : LEAN, Math.atan2(off, H * 0.62));   // a fig's massive trunk hardly leans
      q = lean.setFromAxisAngle(axis.set(dz / off, 0, -dx / off), tilt).clone().multiply(spin.setFromAxisAngle(UP, rot));
      const m = Math.min(off, H * 0.62 * Math.tan(tilt) + 0.15 * R);             // about where the crown's middle is drawn
      mx = tx + dx / off * m; mz = tz + dz / off * m;
    }
    if (R > 3.5) r();
    // The street clearance: for the crown's middle as drawn and for where it spreads to (the photo's centre).
    const Rd = drawnRadius(form, H, R), minBase = form === "palm" ? 0 : Math.max(crownClear(cx, cz, Rd, H), off > 0.05 ? crownClear(mx, mz, Rd, H) : 0);
    const bark = F.bark.clone().offsetHSL(0, 0, (r2() - 0.5) * 0.08);
    if (pavedGap(tx, tz) || inRamp(tx, tz, 0) < 0.4 || onRoad(tx, tz) || through(tx, tz, y, H)) continue;                  // (road paved between a ramp and its street, bridges.js)
    const out = inGrove(tx, tz) || inGrove(cx, cz);                      // (the bamboo stands there, below)
    trees.add({ gone: out, x: tx, y, z: tz, lean: q, H, R, sy, cx, cz, tint, bark, form, minBase, stem, room: rootRoom, at: standAt, paved: form === "fig" && (kerbAt(tx, tz) ?? 9) < 4.5, slope: slopeAt(tx, tz) });
    if (out) continue;
    obstacles.push([tx, tz, H < BUSH && !minBase && form !== "palm" ? Math.min(2, 0.9 * R) : 0.05 + 0.0085 * H, form === "fig" ? 2.4 * stem : 0]);   // the fourth: how far a fig's roots reach (trees.js)
    forms[form] = (forms[form] || 0) + 1;
  }
  // The Bamboo Grove (bamboo.js), clear of its benches.
  if (S.scene === "cbd" && city.data) {
    const rg = rng(6067), { width, height } = city.data.meta, seats = (city.data.footpath?.furniture || []).map(f => [f[0] - width / 2, f[1] - height / 2]).filter(([x, z]) => inGrove(x, z));
    const GREEN = C("#747850"), STRAW = C("#a2946c"), LEAVES = C("#587338");
    for (const { x, z, face, kind } of groveClumps((x, z) => seats.some(([a, b]) => Math.hypot(a - x, b - z) < 1.35))) { yield;
      const y = standAt(x, z), H = (kind === "edge" ? 13.5 : 16.5) + 4 * rg(), tint = LEAVES.clone().offsetHSL((rg() - 0.5) * 0.03, 0, (rg() - 0.5) * 0.05);
      trees.add({ x, y, z, lean: 0, H, R: 2.1, sy: 1, cx: x, cz: z, tint, bark: GREEN.clone().offsetHSL((rg() - 0.5) * 0.03, 0, (rg() - 0.5) * 0.06), straw: STRAW, form: "bamboo", face, kind, slope: slopeAt(x, z) });
      obstacles.push([x, z, kind === "path" ? 0.65 : 0.85, 0]);
      forms.bamboo = (forms.bamboo || 0) + 1;
    }
  }
  yield; group.add(...trees.meshes(instanced, std)); yield;

  // ---------- street lights: on footpaths, every seventh road-edge cell ----------
  const poles = [], arms = [], heads = [];
  // In the city a street lamp stands 0.9 m behind the kerb with its arm square out over the road. The rules that place them know only
  // 5 m cells and footway lines a metre or two out, so a post could stand in the road or well back, its arm along the grid. The kerb
  // field leads it there: it holds the distance to the kerb. Left where it is with no kerb within 6 m behind it (a park); left out if it
  // would stand in the road, on a building or within 7 m of another.
  // (nor under a station's or a jetty's open roof, which the post or its arm would come up through)
  const roofed = (x, z) => S.scene === "cbd" && city.data && underRoof(city.data.buildings, x + city.data.meta.width / 2, z + city.data.meta.height / 2) < 12;
  // Clear of every trunk's foot: a lamp whose place a tree has taken stands along the kerb from it.
  const trunksAt = new Map(), sq = v => Math.floor(v / 4);
  const seats = S.scene === "cbd" ? (city.data.footpath?.furniture || []).map(f => [f[0] - city.data.meta.width / 2, f[1] - city.data.meta.height / 2, 0.35, 0]) : [];   // (nor through a bench)
  for (const o of [...obstacles, ...seats]) { const k = sq(o[0]) * 4096 + sq(o[1]); (trunksAt.get(k) || trunksAt.set(k, []).get(k)).push(o); }
  const inTrunk = (x, z) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of trunksAt.get((sq(x) + a) * 4096 + sq(z) + b) || []) if (Math.hypot(o[0] - x, o[1] - z) < Math.max(o[2], (o[3] || 0) / 2.4 * FIG_FOOT) + 0.35) return true; return false; };
  const put = [], toKerb = (x, z, di, dj) => {
    const k0 = kerbAt(x, z);
    if (k0 == null) return [x, z, di, dj];
    const slope = () => { const gx = kerbAt(x + 1, z) - kerbAt(x - 1, z), gz = kerbAt(x, z + 1) - kerbAt(x, z - 1), L = Math.hypot(gx, gz); return L > 0.5 ? [gx / L, gz / L] : null; };   // away from the road
    const from = [x, z]; let g = null;
    if (k0 < 6) for (let i = 0, k = k0; i < 4; i++) { const n = slope(); if (!n) break; g = n; if (Math.abs(k - 0.9) < 0.25) break; x += g[0] * (0.9 - k); z += g[1] * (0.9 - k); k = kerbAt(x, z); }
    const ok = () => { const k = kerbAt(x, z); return k != null && k >= 0.5 && inTile(x, z, 2) && kindAt(x, z, KIND.BUILDING) < 0.05 && !indoors(city.data.buildings, x + city.data.meta.width / 2, z + city.data.meta.height / 2, 0); };
    if (!ok()) { [x, z] = from; g = null; if (!ok()) return null; }
    if (inTrunk(x, z)) {
      const [tx, tz] = g ? [-g[1], g[0]] : [-dj, di], [u, w] = [x, z]; let clear = false;
      for (let s = 0.5; s <= 5 && !clear; s += 0.5) for (const e of [s, -s]) { x = u + tx * e; z = w + tz * e; if (!inTrunk(x, z) && ok()) { clear = true; break; } }
      if (!clear) return null;
    }
    if (put.some(([u, w]) => (u - x) ** 2 + (w - z) ** 2 < 49)) return null;
    put.push([x, z]);
    return g ? [x, z, -g[0], -g[1]] : [x, z, di, dj];
  };
  if (S.houses.length) {
    for (let j = 1; j < S.NY - 1; j++) for (let i = 1; i < S.NX - 1; i++) {
      const c = j * S.NX + i;
      if (S.kind[c] !== KIND.ROAD || (i * 3 + j * 5) % 7) continue;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = (j + dj) * S.NX + i + di;
        if (S.kind[n] === KIND.ROAD || S.kind[n] === KIND.CHANNEL) continue;
        const at = toKerb(cellX(i) + di * S.DX * 0.52, cellZ(j) + dj * S.DX * 0.52, -di, -dj);
        if (!at) break;
        const [x, z, ax, az] = at, y = standAt(x, z), rot = Math.atan2(ax, az);
        if (Math.min(deckOver(x, z), deckOver(x + ax * 1.6, z + az * 1.6)) < y + 9 || pavedGap(x, z) || inRamp(x, z, 0) < 0.4 || underPassage(x, z) || underPassage(x + ax * 1.6, z + az * 1.6) || roofed(x, z) || roofed(x + ax * 1.6, z + az * 1.6)) break;   // a deck or a building overhead
        poles.push([v(x, y, z), Math.atan2(-ax, -az), v(0.16, 7.5, 0.16)]);
        arms.push([v(x + ax * 0.8, y + 7.4, z + az * 0.8), rot, v(0.1, 0.1, 1.7)]);
        heads.push([v(x + ax * 1.6, y + 7.25, z + az * 1.6), rot, v(0.35, 0.16, 0.6)]);
        break;
      }
    }
  }
  for (const l of cbdLights) { yield;
    const at = toKerb(...l);
    if (!at) continue;
    const [x, z, di, dj] = at;
    const y = standAt(x, z), rot = Math.atan2(-di, -dj);
    if (Math.min(deckOver(x, z), deckOver(x + di * 1.8, z + dj * 1.8)) < y + 9 || pavedGap(x, z) || inRamp(x, z, 0) < 0.4 || underPassage(x, z) || underPassage(x + di * 1.8, z + dj * 1.8) || roofed(x, z) || roofed(x + di * 1.8, z + dj * 1.8)) continue;   // a deck or a building overhead: no lamp through it
    poles.push([v(x, y, z), 0, v(0.16, 8.5, 0.16)]);
    arms.push([v(x + di * 0.9, y + 8.4, z + dj * 0.9), rot, v(0.1, 0.1, 1.9)]);
    heads.push([v(x + di * 1.8, y + 8.25, z + dj * 1.8), rot, v(0.35, 0.16, 0.6)]);
  }
  const centred = new THREE.BoxGeometry(1, 1, 1);
  // A galvanised post: eight-sided, tapered, on a base plate with a collar and a hatch by the foot.
  const post = quality === "low" ? new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0) : mergeGeometries([
    new THREE.CylinderGeometry(0.36, 0.72, 1, 8, 1, true).translate(0, 0.5, 0), new THREE.CylinderGeometry(0.85, 0.92, 0.012, 8).translate(0, 0.008, 0),
    new THREE.BoxGeometry(2, 0.003, 2).translate(0, 0.0015, 0), new THREE.BoxGeometry(0.5, 0.035, 0.1).translate(0, 0.1, 0.67)].map(g => { const f = g.toNonIndexed(); f.computeVertexNormals(); return f; }));
  // Poles and arms: a fraction of a pixel across once the camera is over SMALL from all of them (farview.js), so not
  // drawn there; the heads, which glow after dark, stay.
  const thin = m => { m.userData.far = "props"; hideBeyond(m, SMALL); return m; };
  group.add(thin(instanced(post, muddy(std({ color: 0x9a9fa2, roughness: 0.6, metalness: 0.2 })), poles, false)));
  group.add(thin(instanced(centred, std({ color: 0x9a9fa2, roughness: 0.6, metalness: 0.2 }), arms, false)));
  const lamp = std({ color: 0xfff6dd, roughness: 0.3 });
  lamp.emissiveNode = lampRGB(1, 0.82, 0.55).mul(uNight.mul(3.2).mul(lampOn(positionWorld)).add(mix(float(0.2), lampOn(positionWorld).mul(0.2), uNight)));   // a faint glow by day, lit after dark until the flood puts it out
  group.add(instanced(centred, lamp, heads, false));
  // After dark each lamp throws a pool of light on the ground below it: drawn by the ground from the night light map
  // (nightlight.js), which reads these heads: [x, head height, z, ground].
  lamps = heads.map(([p], k) => [p.x, p.y, p.z, poles[k][0].y]);
  yield; for (const [p] of poles) obstacles.push([p.x, p.z, 0.1]);

  // ---------- cars: on driveways, plus some parked along the kerb ----------
  const CARS = ["#f2f2ee", "#f2f2ee", "#c9ccce", "#8d9194", "#2b2e31", "#a32a2a", "#2d4f86", "#e8e2d2"].map(C);
  const spots = [...carSpots];
  if (S.houses.length) for (let k = 0; k < 24; k++) {
    const i = 2 + Math.floor(r() * (S.NX - 4)), j = 2 + Math.floor(r() * (S.NY - 4)), c = j * S.NX + i;
    if (S.kind[c] !== KIND.ROAD) continue;
    const alongX = S.kind[c + 1] === KIND.ROAD && S.kind[c - 1] === KIND.ROAD;
    const side = r() < 0.5 ? -1 : 1, off = S.DX * 0.42;
    spots.push({ x: cellX(i) + (alongX ? 0 : side * off), z: cellZ(j) + (alongX ? side * off : 0), rot: alongX ? Math.PI / 2 : 0, r: r() });
  }
  // The same vehicles as the CBD's, all parked: they float, then fill, as the water rises (vehicles.js).
  group.add(...yield* vehiclePieces(spots.map(s => [s.x, s.z, s.rot, s.r > 0.8 ? 1 : 0, CARS[Math.floor(s.r * CARS.length)], true])));

  scene.add(group);
}
