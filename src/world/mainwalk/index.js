// The buildings that tell you where you are on the main walks (Queen Street Mall, Edward Street, Grey Street, Fish
// Lane), modelled by hand in code: each in its own module, on its real outline, with heights off the State's 2019
// LiDAR and its form by eye from openly licensed photographs (Wikimedia Commons) and the Queensland Heritage Register,
// named in its module.
//
// How a building is handed over. landmarks.js takes each one's geometry into its own mesh with the landmarks, so it is
// drawn, picked, mirrored and turned pink (its roof) as they are, by the city's own facade shader. Where a building
// has shops at street level (`cut`), city.js still draws its ground storey with their fronts, signs and lit rooms, up
// to that height, and the module draws everything above it; without `cut` the module draws it all. Outlines drawn as
// part of it (`also`: its tiers, and awnings mapped as roofs) are left out of the city.
import { quality, MIRROR_SKIP, WALLS_AT } from "../../render/engine.js";
import { hideBeyond, forgetFar } from "../farview.js";
import { releaseLater } from "../../render/release.js";
import { kit, C } from "./kit.js";
import { buildAnzac } from "./anzac.js";
import { buildLaneSign } from "../fishlane.js";
import macarthur from "./macarthur.js";
import tattersalls, * as tatts from "./tattersalls.js";
import regent, * as regentAt from "./regent.js";
import arcade, * as arcadeAt from "./arcade.js";
import station, * as stationAt from "./station.js";
import fox, * as foxAt from "./fox.js";
import fishlane, * as fishAt from "./fishlane.js";
import bcec, * as bcecAt from "./bcec.js";
import gpo from "./gpo.js";
import smellies from "./smellies.js";
import portoffice, * as portAt from "./portoffice.js";
import wintergarden, * as winterAt from "./wintergarden.js";
import banknsw from "./banknsw.js";
import naldham from "./naldham.js";
import windmill, * as millAt from "./windmill.js";
import treasuryhotel, * as hotelAt from "./treasuryhotel.js";

// What city.js draws below `cut`: its styleFor's fields, an old building's front (heritage) with shopfronts (flag 1).
const front = ({ wall, storey, flags = 1, bay = 3, ww = 0.4, wh = 0.56 }) => ({ wall, style: 3, storey, flags, doorW: 1.8, gs: ww * wh, bay, ww, wh, bal: 0 });
const lower = m => ({ cut: m.CUT, style: front(m.STREET) });
// at: a point inside the outline (world metres); also: points inside other outlines this one is drawn over; awnings: the
// middles of footpath.json's street awnings that this one draws itself; recut: corners of a neighbour's mapped outline that
// runs into this one, and what to put for them (the bus station by the Bank of New South Wales, 13 m into its front); middle: where the
// outline's middle belongs, when the survey has the building beside its mapped place; tall: its height where the data only guessed it.
const SPECS = [
  { key: "macarthur", at: [135, -422], build: macarthur, style: front({ wall: C("#d3b99b"), storey: 4, flags: 4 }) },
  { key: "tattersalls", at: [90, -385], also: [[88, -400]], build: tattersalls, ...lower(tatts) },
  { key: "regent", at: [5, -308], awnings: [[-8, -329.5]], build: regent, ...lower(regentAt) },
  { key: "arcade", at: [-64, -362], awnings: [[-42.5, -330], [-35, -336.5]], build: arcade, ...lower(arcadeAt) },
  { key: "station", at: [-728, 311], also: [[-742.9, 285.9], [-730.7, 292.5], [-713.5, 320.6]], build: station, posts: stationAt.posts, ...lower(stationAt) },
  { key: "fox", at: [-845, 217], also: [[-836, 230]], build: fox, ...lower(foxAt) },
  { key: "fishlane", at: [-905, 255], build: fishlane, ...lower(fishAt) },
  { key: "bcec", at: [-740, 500], also: [[-588, 500]], build: bcec, posts: bcecAt.posts, style: { ...front({ wall: C("#d5cdb6"), storey: 5.5, flags: 0 }), style: 1, gs: 0.5 } },
  { key: "smellies", at: [392, -42], awnings: [[409.7, -43.3]], build: smellies, style: front({ wall: C("#bf8268"), storey: 5, flags: 8 }) },
  { key: "portoffice", at: [382, -62], awnings: [[367.8, -66.1]], build: portoffice, posts: portAt.posts, style: front({ wall: C("#d2c2a0"), storey: 3.9, flags: 0 }) },
  { key: "wintergarden", at: [52, -319], awnings: [[45.5, -375.5], [36.4, -367.7], [31.4, -363.5], [27.9, -360.4], [23, -356.2], [6.7, -342.2], [-2.8, -334.1]], build: wintergarden, ...lower(winterAt), style: { ...front(winterAt.STREET), style: 1 } },
  { key: "banknsw", at: [-208, -135], build: banknsw, style: front({ wall: C("#cbb192"), storey: 5, flags: 4 }), recut: [[[-216.2, -143.8], [-216.6, -144.7]], [[-206.25, -152.24], [-207.5, -153.7]]] },
  { key: "naldham", at: [403, -237], build: naldham, style: front({ wall: C("#ebe1cb"), storey: 4.75, flags: 2 }) },
  { key: "windmill", at: [-290.5, -717.5], build: windmill, middle: millAt.MIDDLE, tall: 17.9, posts: millAt.posts, style: front({ wall: C("#a89c86"), storey: 3, flags: 4 }) },
  { key: "treasuryhotel", at: [-163, -79], awnings: [[-171.6, -73.45], [-164.85, -70.65], [-156.5, -78.25]], build: treasuryhotel, posts: hotelAt.posts, style: front(hotelAt.STREET), recut: [[[-167.7, -69.2], [-166.3, -69.3]], hotelAt.CORNER] },
  { key: "gpo", at: [213, -455], build: gpo, style: front({ wall: C("#cbb48e"), storey: 5.3, flags: 6 }) },
];
// What stands on the footpath in front of them (awning posts, the raked columns), for camera/solids.js: [x, z, radius].
export const handPosts = [];
// Their street doors, for sandbags.js: [{ k (the building), x, z, nx, nz, w }]. (Only of those drawn whole here: the others' shopfronts are the city's.)
export const handDoors = [];

// For footpath.js: an awning (its wall line, world metres) that one of these buildings draws as its own.
export const handAwning = (x0, z0, x1, z1) => found.some(L => (L.awnings || []).some(([x, z]) => Math.hypot((x0 + x1) / 2 - x, (z0 + z1) / 2 - z) < 3));
let found = [];
const hand = new Map(), cuts = new Map();                // building object → style; index → cut
export const handStyle = b => hand.get(b);
export const handCut = k => cuts.get(k);

const inside = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1])) c = !c; return c; };

// Which outlines are which, for setLandmarkData: [{ key, main, ks, skip, build }].
export function findWalk(d) {
  hand.clear(); cuts.clear(); found = []; handPosts.length = handDoors.length = 0;
  const bs = d?.buildings, ox = d.meta.width / 2, oz = d.meta.height / 2, out = [];
  const off = new URLSearchParams(location.search).get("nomainwalk");   // "" leaves them all out, "gpo,fox" just those
  if (off === "") return out;
  for (const sp of SPECS) {
    if (off?.split(",").includes(sp.key)) continue;
    const has = ([x, z]) => bs.findIndex(b => !b.part && b.of == null && inside(x + ox, z + oz, b.rings[0])), k = has(sp.at);
    if (k < 0) continue;
    const skip = [], [was, now] = sp.recut || [];
    if (was) for (const b of bs) { const r = b.rings[0], i = r.findIndex((v, i) => i % 2 === 0 && Math.hypot(v - ox - was[0][0], r[i + 1] - oz - was[0][1]) < 0.2); if (i >= 0) { r.splice(i, was.length * 2, ...now.flatMap(([x, z]) => [x + ox, z + oz])); break; } }
    if (sp.middle) { const r = bs[k].rings[0]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); } const dx = sp.middle[0] + ox - (x0 + x1) / 2, dz = sp.middle[1] + oz - (z0 + z1) / 2; for (let i = 0; i < r.length; i += 2) { r[i] += dx; r[i + 1] += dz; } }
    if (sp.tall) bs[k].h = sp.tall;
    bs.forEach((t, i) => { if (t.of === k || (i !== k && (sp.also || []).some(([x, z]) => inside(x + ox, z + oz, t.rings[0])))) skip.push(i); });
    if (sp.cut == null) skip.push(k); else { cuts.set(k, sp.cut); }
    if (sp.style) hand.set(bs[k], sp.style);
    out.push({ ...sp, main: k, ks: [k], skip, hand: true });
  }
  return found = out;
}

// One building's geometry: { roof, rest } for the landmarks' mesh; its small parts are kept for buildFine.
let fine = [];
export function buildHand(L, b, W, meta) {
  const ox = meta.width / 2, oz = meta.height / 2, r = b.rings[0], ring = [];
  for (let i = 0; i < r.length; i += 2) ring.push([r[i] - ox, r[i + 1] - oz]);
  let far = 0, ang = 0.01; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > far) { far = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]) || 0.01; } });
  const K = kit(b.base * W.vex, L.seed || 0, ang, quality === "low");
  L.build(K, { ring, b, shops: (b.sn || []).map(s => s[2]) });
  if (!L.stood) { handPosts.push(...(L.posts || [])); if (L.cut == null) for (const [x, z, nx, nz, w] of K.doors) handDoors.push({ k: L.main, x, z, nx, nz, w }); L.stood = true; }   // once, however often it is built
  if (K.fine.count) fine.push({ key: L.key, g: K.fine.geometry() });
  return { roof: K.roof.count ? [K.roof.geometry()] : [], rest: K.rest.count ? [K.rest.geometry(quality === "low" ? null : ring)] : [] };
}

// The Shrine in Anzac Square, which no outline stands for (anzac.js): its geometry for the landmarks' mesh.
export function buildShrine() {
  const g = buildAnzac(quality === "low");
  if (g?.fine) fine.push({ key: "anzac", g: g.fine });
  return g ? [g.main] : [];
}
// Nor for the name over Fish Lane (fishlane.js).
export function buildSign() {
  const g = buildLaneSign(quality === "low");
  if (g?.fine) fine.push({ key: "fish lane sign", g: g.fine });
  return g ? [g.main] : [];
}

// The small parts (glazing bars, dentils, balusters, lettering): a mesh a building, hidden from farther than they show.
const NEAR = { high: 260, low: 110 };
let meshes = [];
export function buildFine(scene, material) {
  forgetFar(o => o.userData.far === "mainwalk");
  for (const m of meshes) { scene.remove(m); m.geometry.dispose(); }
  meshes = fine.map(({ key, g }) => {
    const m = material(g); m.name = `mainwalk ${key}`; m.receiveShadow = true; m.userData.far = "mainwalk"; m.layers.set(MIRROR_SKIP); m.renderOrder = WALLS_AT;   // with the walls, nearest first
    scene.add(m); hideBeyond(m, quality === "low" ? NEAR.low : NEAR.high); releaseLater(g);
    return m;
  });
  fine = [];
}
