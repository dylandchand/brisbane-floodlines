// CBD bridges and viaducts from OpenStreetMap (bridge=yes ways: road, rail, foot), drawn as decks on piers.
// OSM gives a bridge's line and class, not its height. Where the 2019 LiDAR saw the deck, its height is measured
// (decks.json, tools/cbd/decks.mjs: at every 5 m along each way). Elsewhere it is estimated: ways that share end
// points are chained into one structure, its free ends sit on the ground (the abutments), and in between the deck
// rises at no more than 8% to clear the ground by a fixed margin. Over the river, heights are measured from the
// highest tide, never from the bed (the tile's bed is a made-up channel 9.8 m deep, and a clearance over it put
// the Captain Cook Bridge under the 2022 flood): a deck that crosses to the other bank keeps the published
// clearance of its navigation span; one that runs along the river (the Riverside Expressway, riverwalks) clears
// the tide like land. The flow model ignores decks: water passes under every bridge.
import * as THREE from "three/webgpu";
import { vertexColor, normalWorld, normalWorldGeometry, positionWorld, cameraPosition, distance, smoothstep, step, mix, max, select, fwidth, float, vec2, vec3 } from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { S, KIND } from "../sim/solver.js";
import { ledges, W, groundCell, groundAt } from "./layout.js";
import { city } from "./city.js";
import { densify } from "./deckline.js";
import { trackGeometry } from "./tracks.js";
import { kerbAt } from "./kerb.js";
import { SIGNATURES } from "./signature/index.js";
import { JUNCTIONS, streetLevel, levelAt, DROP_ENDS, HAND_STAIRS } from "./junctions.js";
import { quality, params } from "../render/engine.js";
import { uNight, uShadowTexel } from "../render/sky.js";
import { nightLightAt, coverOver } from "./nightlight.js";
import { LOOK, uLook } from "../look/block.js";
import { photoSurface, LAYER } from "../look/materials.js";
import { uRainWet, surfaceAt, depthAt } from "../water/field.js";
import { noise2 } from "../water/noise.js";
import { releaseLater } from "../render/release.js";
import { markPosts } from "../camera/decks.js";
import { whole } from "./pace.js";

const SLOPE = 0.08, THICK = 1.4, PIER_EVERY = 38;
const CLEAR = { road: 6.5, rail: 6.5, foot: 4 };                    // over land (and along the river, over the tide), m
// Highest astronomical tide at the City, m AHD: about 2.7 m above LAT at the Port Office gauge, whose LAT is
// 1.254 m below AHD (see the 1974 gauge record). Approximate; the figures it bases are clearances above HAT.
const HAT = 1.5;
// Air draft above HAT under each bridge's navigation span: Maritime Safety Queensland, Port Procedures and
// Information for Shipping (Brisbane), Table 23, August 2023; Neville Bonner from the 2018 edition; Kangaroo
// Point's final 12.7 m from Council. Keyed by any name on the chained ways (OSM names the roads on the two big
// road bridges). Unnamed crossings take the lowest listed in the reach, 11.4 m (Victoria and Merivale: 11.4,
// 11.5).
const AIR = { "Bradfield Highway": 30, "Pacific Motorway": 12.7, "Goodwill Bridge": 13.25, "William Jolly Bridge": 12,
  "Kurilpa Bridge": 11.4, "Neville Bonner Bridge": 11.8, "Kangaroo Point Bridge": 12.7, "Victoria Bridge": 11.4 };
const AIR_DEFAULT = 11.4;
// Published deck widths where OSM's footway (3 m by default) is narrower than the bridge (Wikipedia, Structurae).
const WIDTH = { "Goodwill Bridge": 6.5, "Kurilpa Bridge": 6.5 };
// Walkways along the bank sit just above it: a boardwalk 0.6 m over the ground, 1.2 m over the tide offshore.
const LOW = /boardwalk|riverwalk|mangrove walk/i;
const PATCHES = [[[-679.2, -338.1, 10.8], [-675.4, -334.8, 10.8], [-668.6, -339.5, 10.45], [-672.5, -343.8, 10.88]]];
const TOP = { road: new THREE.Color("#55585c"), rail: new THREE.Color("#6d655b"), foot: new THREE.Color("#a59e8e") };
const STEEL = new THREE.Color("#3a3531");
const SIDE = new THREE.Color("#bdb7aa"), UNDER = new THREE.Color("#8d887e"), PIER = new THREE.Color("#b3ad9f"), HOUSING = new THREE.Color("#3a3d40");
// Boardwalks: weathered hardwood decking on piles, galvanised rails.
const DECKING = new THREE.Color("#8f7c66"), BEARER = new THREE.Color("#6b5d4e"), PILE = new THREE.Color("#776d61"), RAIL = new THREE.Color("#a3a8a7");
// OSM names the roads on the two big road bridges, not the bridges themselves.
const BRIDGE_NAME = { "Bradfield Highway": "Story Bridge", "Pacific Motorway": "Captain Cook Bridge" };
let mesh = null, lights = null;
export const bridgeLabels = [];
// Light fittings on deck undersides (world x, fitting y, z, ground y under it): nightlight.js lights the ground under
// them after dark. Placed by rule, not surveyed: every LIGHT_EVERY m along each deck standing 2.4–22 m clear of land
// (one row, two on decks 12 m or wider), none over the river or over another deck lower down.
export const deckLights = [];
const LIGHT_EVERY = 17;                  // { name, x, y, z } in world space, for ui/labels.js
// Cells where a deck runs 0.3–4.5 m above the ground: a ramp you would walk into, not under. Walk mode's facing
// treats them as walls (ui/walkhud.js). Null on the sample.
export let rampCells = null;
// The underside of the lowest deck over a point (world x, z), or Infinity: props.js keeps lamps out from under decks.
// The paving between a ramp and the street beside it (below), which isn't a deck with room under it: no tree or lamp stands on it.
let gapPaving = [];
let gapBoxes = [];                       // each one's bounds [x0, z0, x1, z1]: asked for every 2 m of footpath, and nearly always nowhere near
export const pavedGap = (x, z) => gapPaving.some((f, i) => { const b = gapBoxes[i]; return x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3] && inQuad(x, z, f); });
const cellKey = (i, j) => i * 65536 + j;         // a square of a grid as one number: a text key for every look-up cost a tenth of a second behind the loading card
const NONE = [];
const over = new Map(), roofed = new Map();   // (roofed: the discs under the footbridges' own canopies, over their decks)
export function deckOver(x, z) {
  let lo = Infinity; const i0 = Math.floor(x / 10), j0 = Math.floor(z / 10);
  for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) for (const [px, pz, r, y] of over.get(cellKey(i, j)) || NONE)
    if (y < lo && (px - x) ** 2 + (pz - z) ** 2 < r * r) lo = y;
  return lo;
}
// Those discs [x, z, radius, underside y] whose middles lie in a box, for the shelter from rain (cover.js).
export const canopyDiscs = (x0, z0, x1, z1) => deckDiscs(x0, z0, x1, z1, roofed);
export function deckDiscs(x0, z0, x1, z1, from = over) {
  const out = [];
  for (let j = Math.floor(z0 / 10) - 1; j <= Math.floor(z1 / 10) + 1; j++) for (let i = Math.floor(x0 / 10) - 1; i <= Math.floor(x1 / 10) + 1; i++) { const b = from.get(cellKey(i, j)); if (b) out.push(...b); }
  return out;
}
// Per structure over the river: its names, whether it crosses, and the lowest underside over water (m AHD).
export const bridgeAudit = [];
// Each structure drawn, for console checks: names, kind, merged (drawn as another deck's footpath, or a street in a
// junction laid by hand), ends [x, y, deck], widest footpath each side, points with the parapet open each side.
export const bridgeSegs = [];
// What walk mode stands on (camera/decks.js): { pieces, grid } with each drawn deck as strips along its centreline (a
// 5 m step each: the roadway and footpaths, `stand` unless rail), its parapets and boardwalk rails as thin quads, and
// the road paved between decks and the Turbot junction's retaining-wall tops as quads. World metres; grid: 10 m
// buckets of pieces.
export const walkDeck = { pieces: [], grid: null };
// Where people walk on the decks (people.js): each walkable deck's line in world metres, the height walked on at each
// point (y, a road deck's footpaths a kerb's height up), the lanes across it ([lo, hi] offsets left of the line; a
// footbridge one, a road deck one per footpath), and whether each end comes down to the street (people step off
// there, and turn back at any other end).
export const deckWalks = [];
export const signatureInput = [];                // what the named bridges are built from, for console checks
// The road bridges cars drive over (traffic.js), by features.json bridge index: the way cut into 5 m steps (flat
// local x, y) and the drawn deck's top at each step (world y), from the chain it is drawn in.
export const bridgeRoads = [];

// Land cells labelled by bank (4-connected, not through the river): 0 for river, 1, 2 … for each landmass.
function banks() {
  const { NX, NY } = S, lab = new Int32Array(NX * NY), q = new Int32Array(NX * NY);
  let id = 0;
  for (let s0 = 0; s0 < NX * NY; s0++) {
    if (lab[s0] || S.kind[s0] === KIND.CHANNEL) continue;
    lab[s0] = ++id; let h = 0, t = 0; q[t++] = s0;
    while (h < t) {
      const c = q[h++], i = c % NX;
      for (const n of [i > 0 ? c - 1 : -1, i < NX - 1 ? c + 1 : -1, c - NX, c + NX])
        if (n >= 0 && n < NX * NY && !lab[n] && S.kind[n] !== KIND.CHANNEL) { lab[n] = id; q[t++] = n; }
    }
  }
  return lab;
}

export const buildBridges = (...a) => whole(bridgePieces(...a));
export function* bridgePieces(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (lights) { scene.remove(lights); lights.geometry.dispose(); lights = null; }
  deckLights.length = 0; riverPiers.length = 0;
  walkDeck.pieces = []; walkDeck.grid = null; deckWalks.length = 0;
  rampCells = null;
  over.clear(); roofed.clear(); gapPaving = []; gapBoxes = [];
  if (S.scene !== "cbd" || !city.data?.features?.bridges) return;
  rampCells = new Uint8Array(S.NX * S.NY);
  const { meta, features } = city.data, ox = meta.width / 2, oz = meta.height / 2;
  const cellOf = (x, y) => {
    const i = Math.min(S.NX - 1, Math.max(0, Math.floor(x / S.DX))), j = Math.min(S.NY - 1, Math.max(0, Math.floor(y / S.DX)));
    return j * S.NX + i;
  };
  const ground = (x, y) => groundCell(cellOf(x, y));
  const river = (x, y) => S.kind[cellOf(x, y)] === KIND.CHANNEL;
  const bank = banks();
  bridgeAudit.length = 0;
  bridgeRoads.length = 0;
  landPiers.length = 0;

  const parts = [], decks = [], lightSpots = [], hx = (S.NX - 1) / 2 * S.DX, hz = (S.NY - 1) / 2 * S.DX;
  bridgeLabels.length = 0;
  // Pass 1: each chain densified to ~5 m (so the river is seen), with its ground, which points lie off the tile
  // or over the river, and its runs over the river with the bank before and after (−1 off the tile).
  const bankAt = (x, y, off) => off ? -1 : bank[cellOf(x, y)];
  const all = [];
  // Each way cut into 5 m steps as decks.mjs cut it, with its measured heights (m AHD, null where unmeasured).
  const measured = city.data.decks?.ways;
  const ways = features.bridges.map((w, i) => {
    const d = densify(w.pts), z = measured?.[i];
    const pts = []; for (let k = 0; k < d.xs.length; k++) pts.push(d.xs[k], d.ys[k]);
    return { ...w, w: deckWidth(w), pts, z: z && z.length === d.xs.length ? z.map(v => v == null ? null : v / 100) : null };
  });
  // Where a road at ground level (features.json roads: bridges and tunnels left out) touches a bridge way, the deck
  // meets the street: an abutment, even where two bridge ways start there (the Creek Street and Wickham Terrace
  // ramps fork off Creek Street at grade behind Central Station).
  const grade = new Set();
  yield; for (const r of features.roads || []) for (let k = 0; k < r.p.length; k += 2) grade.add(`${Math.round(r.p[k])},${Math.round(r.p[k + 1])}`);
  const gAt = (x, y) => groundAt(x - ox, y - oz) / W.vex;
  const extended = [];
  // Where mapped streets run under this one, away from its ends: how far along it (m).
  // (Asked up to three times of a chain, against every road: the answer is kept while the chain is as it was, and a road whose box misses it is passed over.)
  const box = p => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (let k = 0; k < p.length; k += 2) { a = Math.min(a, p[k]); c = Math.max(c, p[k]); b = Math.min(b, p[k + 1]); d = Math.max(d, p[k + 1]); } return [a - 0.1, b - 0.1, c + 0.1, d + 0.1]; };
  const roadBoxes = (features.roads || []).map(r => box(r.p)), crossed = new Map();
  const crossesStreet = chain => { const m = crossed.get(chain); if (m && m.pts === chain.pts && m.n === chain.pts.length) return m.v; const v = streetsUnder(chain); crossed.set(chain, { pts: chain.pts, n: chain.pts.length, v }); return v; };
  const streetsUnder = chain => { const p = chain.pts, at = [0], hits = [], B = box(p); for (let k = 2; k < p.length; k += 2) at.push(at.at(-1) + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1])); for (const [n, r] of (features.roads || []).entries()) if (roadBoxes[n][0] < B[2] && roadBoxes[n][2] > B[0] && roadBoxes[n][1] < B[3] && roadBoxes[n][3] > B[1]) for (let i = 0; i + 3 < r.p.length; i += 2) { const ax = r.p[i], ay = r.p[i + 1], ex = r.p[i + 2] - ax, ey = r.p[i + 3] - ay;
    for (let k = 0; k + 3 < p.length; k += 2) { const fx = p[k + 2] - p[k], fy = p[k + 3] - p[k + 1], d = ex * fy - ey * fx; if (Math.abs(d) < 1e-6) continue; const t = ((p[k] - ax) * fy - (p[k + 1] - ay) * fx) / d, u = ((p[k] - ax) * ey - (p[k + 1] - ay) * ex) / d; const q = at[k / 2] + u * Math.hypot(fx, fy); if (t < 0 || t > 1 || u < 0 || u > 1 || (i === 0 && t < 0.01) || (i + 4 === r.p.length && t > 0.99) || q < 1 || q > at.at(-1) - 1) continue; hits.push([q, gAt(ax + ex * t, ay + ey * t)]); } }
    return hits.length ? { hits, len: at.at(-1) } : null; };
  const flights = [];                    // stairs down from the ends that stay up
  const besideBuilding = (x, y) => { for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (S.kind[cellOf(x + a * S.DX, y + b * S.DX)] === KIND.BUILDING) return true; return false; };
  for (const chain of chains(ways, grade)) { yield;
    for (const end of [0, 1]) if (end ? chain.free1 : chain.free0) { const e = landEnd(chain, end, gAt, (x, y) => S.kind[cellOf(x, y)] === KIND.BUILDING, besideBuilding, crossesStreet) || extendEnd(chain, end, features.roads || [], gAt); if (e) extended.push(e); }
    if (chain.kind === "foot" && chain.z.every(v => v == null)) staysUp(chain, crossesStreet(chain), gAt, flights);
    const { xs, ys, s, z: mz } = densify(chain.pts, chain.z);
    const N = xs.length, len = s[N - 1];
    if (len < 8) continue;
    if (mz) dropDips(mz, s);
    const off = xs.map((x, k) => Math.abs(x - ox) > hx + S.DX / 2 || Math.abs(ys[k] - oz) > hz + S.DX / 2);
    const g = xs.map((x, k) => ground(x, ys[k])), wet = xs.map((x, k) => !off[k] && river(x, ys[k]));
    const runs = [];
    for (let k = 0; k < N;) {
      if (!wet[k]) { k++; continue; }
      let e = k; while (e < N && wet[e]) e++;
      // Before and after the run: a bank, the river (0: the chain itself starts or ends over water, a pontoon),
      // or −1 off the tile.
      runs.push({ k, e, a: k > 0 ? bankAt(xs[k - 1], ys[k - 1], off[k - 1]) : 0, b: e < N ? bankAt(xs[e], ys[e], off[e]) : 0 });
      k = e;
    }
    const air = [...chain.names].map(nm => AIR[nm]).find(v => v !== undefined);
    // A crossing: land on different banks before and after. A run cut by the tile edge crosses only if the
    // structure is a known bridge (named in AIR) or runs beside one (pass 2).
    for (const r of runs) r.cross = r.a > 0 && r.b > 0 && r.a !== r.b ? 1 : (r.a < 0 || r.b < 0) && r.e - r.k > 8 ? (air !== undefined ? 1 : -1) : 0;
    all.push({ chain, xs, ys, s, N, len, off, g, wet, runs, air, mz });
  }
  // Pass 2: an unnamed run cut by the edge (the Story Bridge's footways, a second carriageway) takes the
  // clearance of a named crossing within 30 m of its middle, else counts as running along the river.
  for (const c of all) for (const r of c.runs) { yield;
    if (r.cross !== -1) continue;
    const m = (r.k + r.e) >> 1, mx = c.xs[m], my = c.ys[m];
    const twin = all.find(o => o.air !== undefined && o.runs.some(q => q.cross === 1) && o.xs.some((x, k) => (x - mx) ** 2 + (o.ys[k] - my) ** 2 < 900));
    r.cross = twin ? 1 : 0;
    if (twin) c.air = twin.air;
  }
  // Pass 3: deck heights. Over a crossing the underside clears the tide by the published air draft across the
  // middle half of the river (the navigation span; all of a run cut by the edge, whose middle is unknown); over
  // other river the deck clears the tide as it would land; off the tile nothing is required. A free end lands
  // on the ground (on a tidal flat, no lower than the tide); an end off the tile is not an end.
  let nMeasured = 0;
  const segs = [];
  for (const { chain, xs, ys, s, N, len, off, g, wet, runs, air: a, mz } of all) { yield;
    const low = [...chain.names].some(nm => LOW.test(nm)), land = low ? 0.6 : CLEAR[chain.kind], air = a ?? AIR_DEFAULT;
    const ge = g.map((v, k) => wet[k] ? Math.max(v, HAT) : v);
    const need = g.map((v, k) => off[k] ? -Infinity : wet[k] ? HAT + (low ? 1.2 : land) : v + (chain.overStreet ? 5 : land));
    const cross = new Uint8Array(N);
    for (const r of runs) {
      if (r.cross !== 1) continue;
      const cut = r.a < 0 || r.b < 0, s0 = s[r.k], s1 = s[r.e - 1], q0 = s0 + (s1 - s0) * 0.25, q1 = s1 - (s1 - s0) * 0.25;
      for (let k = r.k; k < r.e; k++) { cross[k] = 1; if (cut || (s[k] >= q0 && s[k] <= q1)) need[k] = HAT + air + THICK; }
    }
    const firstIn = off.indexOf(false), lastIn = off.lastIndexOf(false);
    if (firstIn < 0) continue;
    const free0 = chain.free0 && !off[0], free1 = chain.free1 && !off[N - 1];
    const a0 = free0 ? ge[0] : Math.max(ge[firstIn], need[firstIn]), a1 = free1 ? ge[N - 1] : Math.max(ge[lastIn], need[lastIn]);
    const deck = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      let d = a0 + (a1 - a0) * s[k] / len;
      for (let q = 0; q < N; q++) d = Math.max(d, need[q] - SLOPE * Math.abs(s[k] - s[q]));
      if (free0) d = Math.min(d, a0 + SLOPE * s[k]);
      if (free1) d = Math.min(d, a1 + SLOPE * (len - s[k]));
      deck[k] = d;
    }
    // Measured: where the LiDAR saw the deck, its height; between two measured points, the line between them; from
    // the last one to a free end, straight down to the ground there; to an end that isn't free, level. A structure
    // seen along under a third of its length keeps the estimate: it was built after the 2019 flight (the Kangaroo
    // Point and Neville Bonner bridges), and what was seen is something else at its landing.
    const seen = []; for (let k = 0; k < N; k++) if (mz[k] != null) seen.push(k);
    if (seen.length >= N / 3) {
      nMeasured++;
      const f = seen[0], l = seen[seen.length - 1];
      for (let k = 0, p = f; k < N; k++) {
        if (mz[k] != null) { deck[k] = mz[k]; p = k; continue; }
        if (k < f) deck[k] = free0 ? ge[0] + (mz[f] - ge[0]) * s[k] / Math.max(1e-6, s[f]) : mz[f];
        else if (k > l) deck[k] = free1 ? ge[N - 1] + (mz[l] - ge[N - 1]) * (len - s[k]) / Math.max(1e-6, len - s[l]) : mz[l];
        else { let q = k + 1; while (mz[q] == null) q++; deck[k] = mz[p] + (mz[q] - mz[p]) * (s[k] - s[p]) / (s[q] - s[p]); }
      }
      // Where the survey kept a deck in its ground (along the river, below 8 m: tools/cbd/build.mjs), deck and
      // ground are one surface: keep the deck just over it.
      // A free end is an abutment: the deck comes down to the street there at no more than 10% (the squares nearest
      // an end read the ramp beyond it). Not one measured more than 2.5 m up at its very end: it was brought down onto the road it crosses.
      for (let k = 0; k < N; k++) {
        if (free0 && !(mz[0] - ge[0] > 2.5)) deck[k] = Math.min(deck[k], ge[0] + 0.1 * s[k]);
        if (free1 && !(mz[N - 1] - ge[N - 1] > 2.5)) deck[k] = Math.min(deck[k], ge[N - 1] + 0.1 * (len - s[k]));
        deck[k] = Math.max(deck[k], g[k] + 0.15);
      }
    }
    // An end within 1.2 m of the street under it meets the street flush (just under the drawn ground, which is
    // interpolated between cell centres), easing over its last 10 m; else a lip shows across the road.
    for (const e of [0, N - 1]) {
      const ge = groundAt(xs[e] - ox, ys[e] - oz) / W.vex, d = deck[e] - ge;
      if (!(d > 0.01 && d < 1.2)) continue;
      for (let k = 0; k < N; k++) {
        const f = 1 - Math.abs(s[k] - s[e]) / 10; if (f <= 0) continue;
        deck[k] -= (d + 0.03) * f * f * (3 - 2 * f);
      }
    }
    // Raised walkway levels laid by hand (junctions.js LEVELS): footways inside stand at the level, and a footbridge
    // running in eases to it over the last `ease` metres outside.
    let wide = Math.max(chain.w, ...[...chain.names].map(nm => WIDTH[nm] ?? 0));
    if (chain.kind === "foot") {
      const lv = xs.map((x, k) => levelAt(x, ys[k]));
      const ins = []; for (let k = 0; k < N; k++) if (lv[k]) ins.push(k);
      if (ins.length) {
        const L = lv[ins[0]];
        if (ins.length >= N / 2) wide = Math.max(wide, L.width);
        for (let k = 0; k < N; k++) {
          if (lv[k]) { deck[k] = Math.max(lv[k].level, g[k] + 0.15); continue; }
          let d = Infinity; for (const q of ins) d = Math.min(d, Math.abs(s[k] - s[q]));
          if (d >= L.ease) continue;
          const u = d / L.ease, f = u * u * (3 - 2 * u);
          deck[k] = L.level + (deck[k] - L.level) * f;
        }
      }
    }
    if (wet.some(Boolean)) {
      let lo = Infinity, span = -Infinity;
      for (let k = 0; k < N; k++) if (wet[k]) { lo = Math.min(lo, deck[k] - THICK); if (cross[k]) span = Math.max(span, deck[k] - THICK); }
      bridgeAudit.push({ names: [...chain.names].join(" / ") || "(unnamed " + chain.kind + ")", crosses: cross.some(Boolean),
        span: span > -Infinity ? +span.toFixed(2) : null, lowest: +lo.toFixed(2), air: cross.some(Boolean) ? air : null });
    }
    for (let k = 0; k < N; k++) {
      const up = deck[k] - g[k];
      if (up < 0.3 || up > 4.5) continue;
      const r = Math.ceil(chain.w / 2 / S.DX);
      const i0 = Math.floor(xs[k] / S.DX), j0 = Math.floor(ys[k] / S.DX);
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const i = i0 + di, j = j0 + dj;
        if (i >= 0 && j >= 0 && i < S.NX && j < S.NY && Math.hypot(di, dj) * S.DX <= chain.w / 2 + S.DX / 2) rampCells[j * S.NX + i] = 1;
      }
    }
    // Lift into the view: terrain is stretched by W.vex, decks keep true size above the stretched ground line.
    const base = k => (a0 + (a1 - a0) * s[k] / len) * (W.vex - 1);
    const Y = Array.from(deck, (d, k) => d + base(k));
    // A boardwalk: a walkway named as one, or one out over the river that keeps low (its deck within 4.5 m of the
    // tide or the bank for half its length, 5 m for four fifths) rather than crossing.
    const clr = Array.from(deck, (d, k) => d - Math.max(g[k], HAT)).sort((a, b) => a - b);
    const board = chain.kind === "foot" && !cross.some(Boolean) && (low || (wet.some(Boolean)
      && clr[N >> 1] <= 4.5 && clr[Math.floor(N * 0.8)] <= 5));
    segs.push({ chain, xs, ys, s, N, len, deck, Y, w: wide, kind: chain.kind, mz, measured: seen.length >= N / 3, ground: g, free0, free1, wet, board });
  }

  // Deck tops along each drivable road bridge, from the nearest point of the chain it is drawn in (run again once
  // the decks are levelled with the roads beside them, below).
  const roadHeights = () => { for (const g of segs) for (const i of g.chain.members || []) {
    const b = features.bridges[i]; if (b.kind !== "road" || !b.c) continue;
    const d = densify(b.pts), y = [], p = [];
    for (let k = 0; k < d.xs.length; k++) {
      let best = Infinity, v = null;
      for (let q = 0; q < g.N; q++) { const e = (g.xs[q] - d.xs[k]) ** 2 + (g.ys[q] - d.ys[k]) ** 2; if (e < best) { best = e; v = g.Y[q]; } }
      p.push(d.xs[k], d.ys[k]); y.push(best < 16 ? v : null);
    }
    bridgeRoads[i] = { p, y };
  } };
  roadHeights();

  // Pass 4, how the decks meet. A footway that runs beside a road deck at its level (OSM maps a viaduct's footpaths
  // as their own bridges) becomes that deck's footpath, raised a kerb's height, rather than a strip of its own with
  // a gap between. A footway that ends up inside a junction laid by hand (junctions.js) is a street there, not a
  // bridge. And where two decks meet, or a deck meets a street, at the same level, the parapet opens.
  const B = 10, grid = new Map(), put = (x, y, v) => { const k = cellKey(Math.floor(x / B), Math.floor(y / B)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(v); };
  const near = (x, y, f) => {
    const i0 = Math.floor(x / B), j0 = Math.floor(y / B);
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) for (const v of grid.get(cellKey(i, j)) || NONE) f(v);
  };
  const dirOf = (g, k) => {
    const a = Math.max(0, k - 1), b = Math.min(g.N - 1, k + 1), dx = g.xs[b] - g.xs[a], dy = g.ys[b] - g.ys[a], m = Math.hypot(dx, dy) || 1;
    return [dx / m, dy / m];
  };
  // A road deck meets the street it joins at that street's width: within 6 m of an end, the nearest end of an
  // at-grade road (features.json) sets the half width there, and the deck eases to its own over the last 25 m
  // (smoothstep), so one road runs on instead of two widths butting together.
  // Along a chain each point takes the width of the way it lies on (the expressway's two-lane stretch is not as
  // wide as the four-lane one it runs into), eased over 15 m either side so the edge doesn't step.
  for (const g of segs) { yield;
    g.hw = new Float64Array(g.N).fill(g.w / 2);
    if (g.kind !== "road" || g.chain.members.length < 2) continue;
    const lines = g.chain.members.map(i => { const d = densify(features.bridges[i].pts); return { xs: d.xs, ys: d.ys, w: ways[i].w }; });
    const raw = g.xs.map((x, k) => {
      let best = Infinity, w = g.w;
      for (const l of lines) for (let q = 0; q < l.xs.length; q++) { const e = (l.xs[q] - x) ** 2 + (l.ys[q] - g.ys[k]) ** 2; if (e < best) { best = e; w = l.w; } }
      return w / 2;
    });
    for (let k = 0; k < g.N; k++) {
      let sum = 0, n = 0;
      for (let q = k; q >= 0 && g.s[k] - g.s[q] <= 15; q--) { sum += raw[q]; n++; }
      for (let q = k + 1; q < g.N && g.s[q] - g.s[k] <= 15; q++) { sum += raw[q]; n++; }
      g.hw[k] = sum / n;
    }
  }
  for (const g of segs) { yield;
    if (g.kind !== "road") continue;
    for (const e of [0, g.N - 1]) {
      let best = null, bd = 6;
      for (const r of features.roads || []) for (const q of [0, r.p.length - 2]) {
        const d = Math.hypot(r.p[q] - g.xs[e], r.p[q + 1] - g.ys[e]); if (d < bd) { bd = d; best = r; }
      }
      if (!best || !(best.k > 2) || Math.abs(best.k / 2 - g.hw[e]) < 0.2) continue;
      const L = Math.min(25, g.len * 0.45), a = best.k / 2;
      for (let k = 0; k < g.N; k++) {
        const u = Math.abs(g.s[k] - g.s[e]) / L; if (u >= 1) continue;
        const f = u * u * (3 - 2 * u); g.hw[k] = a + (g.hw[k] - a) * f;
      }
    }
  }
  segs.forEach((g, si) => {
    g.out = [Float64Array.from(g.hw), Float64Array.from(g.hw)];   // left, right: deck edge from the centre
    for (let k = 0; k < g.N; k++) put(g.xs[k], g.ys[k], [si, k]);
  });
  const tails = [];
  for (const f of segs) { yield;
    if (f.kind !== "foot") continue;
    const hf = k => f.mz[k] ?? f.deck[k];          // measured where seen: an estimate can be pulled to a free end's ground
    const hits = [];
    for (let k = 0; k < f.N; k++) {
      let best = null, bd = Infinity;
      near(f.xs[k], f.ys[k], ([si, m]) => {
        const r = segs[si]; if (r.kind !== "road" || (f.mz[k] != null && Math.abs(r.deck[m] - f.mz[k]) > 2.5)) return;   // unmeasured: by plan alone
        const d = Math.hypot(r.xs[m] - f.xs[k], r.ys[m] - f.ys[k]);
        if (d < bd && d <= r.w / 2 + 6) { bd = d; best = [si, m]; }
      });
      if (!best) continue;
      const r = segs[best[0]], [dx, dy] = dirOf(r, best[1]), [fx, fy] = dirOf(f, k);
      if (Math.abs(dx * fx + dy * fy) < 0.87) continue;                         // within 30° of parallel
      const off = (f.xs[k] - r.xs[best[1]]) * -dy + (f.ys[k] - r.ys[best[1]]) * dx, side = off >= 0 ? 0 : 1;
      hits.push({ k, si: best[0], m: best[1], side, out: Math.abs(off) + f.w / 2 });
    }
    // Merged when most of it runs beside decks at their level (which deck may change along it: Turbot Street's
    // north footpath passes its on-ramps); each stretch becomes the footpath of the deck it runs beside.
    if (hits.length >= 0.6 * f.N) {
      f.merged = true;
      const mine = hits;
      for (const h of mine) { const o = segs[h.si].out[h.side]; o[h.m] = Math.max(o[h.m], Math.min(h.out, segs[h.si].hw[h.m] + 4.5)); }
      // A stretch at either end that leaves the deck (Turbot Street's north footpath turns down to the lower Wickham
      // Terrace) is drawn on its own from the footpath's edge: stairs where it falls more than 1 in 8.
      const first = mine[0], last = mine[mine.length - 1];
      for (const [h, ks] of [[first, range(first.k, 0)], [last, range(last.k, f.N - 1)]]) {
        if (ks.length < 2 || Math.abs(f.s[ks.at(-1)] - f.s[ks[0]]) < 6) continue;
        const end = ks.at(-1), free = end === 0 ? f.free0 : f.free1;
        const h0 = segs[h.si].deck[h.m] + 0.15, h1 = free ? f.ground[end] : hf(end);
        const xs = ks.map(k => f.xs[k]), ys = ks.map(k => f.ys[k]), s = [0];
        for (let q = 1; q < ks.length; q++) s.push(s[q - 1] + Math.hypot(xs[q] - xs[q - 1], ys[q] - ys[q - 1]));
        const len = s.at(-1), deck = s.map(v => h0 + (h1 - h0) * v / len);
        tails.push({ chain: { names: new Set(), w: f.w, kind: "foot" }, xs, ys, s, N: ks.length, len, deck, Y: deck.map(v => v * W.vex),
          w: f.w, kind: "foot", mz: deck, stair: Math.abs(h1 - h0) / len > 0.125 });
      }
    } else if (f.xs.filter((x, k) => streetLevel(x, f.ys[k]) != null).length >= f.N / 2) f.merged = true;
  }
  for (const g of tails) { yield;
    const si = segs.length; segs.push(g);
    g.hw = new Float64Array(g.N).fill(g.w / 2); g.out = [Float64Array.from(g.hw), Float64Array.from(g.hw)];
    for (let k = 0; k < g.N; k++) put(g.xs[k], g.ys[k], [si, k]);
  }
  // Footpaths as strips, not spikes: gaps of up to 15 m between widened points are filled in between, stretches
  // under 10 m dropped, and each strip takes its run's median width.
  for (const g of segs) for (const o of g.out) { yield;
    const on = k => o[k] > g.hw[k] + 0.01;
    for (let k = 0, last = -1; k < g.N; k++) if (on(k)) {
      if (last >= 0 && k - last > 1 && g.s[k] - g.s[last] <= 15) for (let q = last + 1; q < k; q++) o[q] = o[last] + (o[k] - o[last]) * (q - last) / (k - last);
      last = k;
    }
    for (let k = 0; k < g.N;) {
      if (!on(k)) { k++; continue; }
      let e = k; while (e + 1 < g.N && on(e + 1)) e++;
      if (g.s[e] - g.s[k] < 10) for (let q = k; q <= e; q++) o[q] = g.hw[q];
      else { const ws = Array.from(o.slice(k, e + 1)).sort((a, b) => a - b), med = ws[ws.length >> 1]; for (let q = k; q <= e; q++) o[q] = med; }
      k = e + 1;
    }
  }
  // Streets at ground level (features.json roads), every 3 m, for the parapet openings.
  const streets = new Map(), putS = (x, y, v) => { const k = cellKey(Math.floor(x / B), Math.floor(y / B)); if (!streets.has(k)) streets.set(k, []); streets.get(k).push(v); };
  // Each sample also carries how far along the street its nearer end is when that end is where a road deck starts
  // (a ramp's approach at grade), else Infinity.
  const deckEnds = []; for (const b of features.bridges) if (b.kind === "road") deckEnds.push([b.pts[0], b.pts[1]], [b.pts.at(-2), b.pts.at(-1)]);
  const atDeck = (x, y) => deckEnds.some(([a, b]) => Math.hypot(a - x, b - y) < 2);
  for (const r of features.roads || []) { yield;
    const n = r.p.length, e0 = atDeck(r.p[0], r.p[1]), e1 = atDeck(r.p[n - 2], r.p[n - 1]);
    let total = 0; for (let k = 2; k < n; k += 2) total += Math.hypot(r.p[k] - r.p[k - 2], r.p[k + 1] - r.p[k - 1]);
    for (let k = 2, run = 0; k < n; k += 2) {
      const ax = r.p[k - 2], ay = r.p[k - 1], L = Math.hypot(r.p[k] - ax, r.p[k + 1] - ay);
      for (let q = 0; q <= L; q += 3) {
        const x = ax + (r.p[k] - ax) * q / L, y = ay + (r.p[k + 1] - ay) * q / L, at = run + q;
        const ramp = Math.min(e0 ? at : Infinity, e1 ? total - at : Infinity);
        putS(x, y, [x, y, (r.k || 6) / 2, ground(x, y), (r.p[k] - ax) / L, (r.p[k + 1] - ay) / L, ramp]);
      }
      run += L;
    }
  }
  const nearS = (x, y, f) => {
    const i0 = Math.floor(x / B), j0 = Math.floor(y / B);
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) for (const v of streets.get(cellKey(i, j)) || NONE) f(v);
  };
  // Roads that run side by side meet level. Where a road deck runs beside the at-grade road a ramp starts from, or
  // beside another road deck, within the reach of the fills below (1.3 m of its height from a street, 0.8 m from a deck), the deck is
  // brought to the street's level (to the other deck's halfway), the change eased out over 30 m along it, so the
  // paving between them lies flat instead of tilting across (by North Quay the expressway's measured deck stood
  // 1.1 m under the street ramp beside it).
  const level = (fromStreets) => {
    const shift = segs.map(g => {
      if (g.merged || g.kind !== "road") return null;
      const d = new Array(g.N).fill(null);
      for (let k = 0; k < g.N; k++) {
        const [dx, dy] = dirOf(g, k); let best = Infinity, v = null;
        for (const side of [0, 1]) {
          const sg = side ? -1 : 1, o = g.out[side][k], ex = g.xs[k] - dy * o * sg, ey = g.ys[k] + dx * o * sg;
          const gapTo = (cx, cy, tx, ty, h) => { const nx = -ty, ny = tx, dd = (ex - cx) * nx + (ey - cy) * ny; return Math.abs(dd) - h; };
          if (fromStreets) nearS(ex - dy * sg * 5, ey + dx * sg * 5, ([x, y, hw, gz, tx, ty, ramp]) => {
            if (!(ramp < 80) || Math.abs(gz - g.deck[k]) > 1.3 || Math.abs(tx * dx + ty * dy) < 0.9) return;
            const gap = gapTo(x, y, tx, ty, hw), al = (x - ex) * dx + (y - ey) * dy;
            if (gap > -0.5 && gap < 16 && Math.abs(al) < 4 && gap < best) { best = gap; v = gz - g.deck[k]; }
          });
          else near(ex - dy * sg * 4, ey + dx * sg * 4, ([ti, m]) => {
            const t = segs[ti]; if (t === g || t.merged || t.kind !== "road") return;
            const [tx, ty] = dirOf(t, m); if (Math.abs(tx * dx + ty * dy) < 0.94 || Math.abs(t.deck[m] - g.deck[k]) > 0.8) return;
            const gap = gapTo(t.xs[m], t.ys[m], tx, ty, Math.max(t.out[0][m], t.out[1][m])), al = (t.xs[m] - ex) * dx + (t.ys[m] - ey) * dy;
            if (gap > -0.5 && gap < 6 && Math.abs(al) < 4 && gap < best) { best = gap; v = (t.deck[m] - g.deck[k]) / 2; }
          });
        }
        d[k] = v;
      }
      // Each found change averaged over 10 m of its neighbours, then eased out to 0 over 30 m beyond the last.
      const D = new Float64Array(g.N);
      for (let k = 0; k < g.N; k++) {
        let sum = 0, n = 0, near0 = Infinity, nv = 0;
        for (let q = 0; q < g.N; q++) {
          if (d[q] == null) continue;
          const ds = Math.abs(g.s[q] - g.s[k]);
          if (ds <= 10) { sum += d[q]; n++; }
          if (ds < near0) { near0 = ds; nv = d[q]; }
        }
        if (n && d[k] != null) D[k] = sum / n;
        else if (near0 < 30) { const u = near0 / 30; D[k] = nv * (1 - u * u * (3 - 2 * u)); }
      }
      return D;
    });
    segs.forEach((g, i) => { const D = shift[i]; if (D) for (let k = 0; k < g.N; k++) { g.deck[k] += D[k]; g.Y[k] += D[k] * W.vex; } });
  };
  yield; level(true); yield; level(false); yield;

  // How the decks meet, in height. Where a deck's end lies on another deck (a footbridge branching off one at QUT,
  // a ramp joining a viaduct), the two are brought to one height there: OSM joins them, but `chains()` joins only two
  // ways that run on from each other, so a branch was its own structure at its own height, a step of up to 3.6 m in
  // mid-air. A measured point stays where the LiDAR saw it and the other deck comes to it; else the deck that ends
  // there moves to the one it meets. The change eases out along the deck that moves over 8 m per metre of it (10–30
  // m), so a footbridge doesn't climb steeper than about 1 in 8. Three rounds settle chains of joins.
  const joints = segs.map(() => [null, null]);       // per seg end: [other seg, its point] once joined
  const sAt = (g, k) => g.s[k];
  const bump = (g, s0, c, L) => {
    for (let k = 0; k < g.N; k++) {
      const u = Math.abs(g.s[k] - s0) / L; if (u >= 1) continue;
      const f = 1 - u * u * (3 - 2 * u); g.deck[k] += c * f; g.Y[k] += c * f * W.vex;
    }
  };
  const walkable = g => g.kind !== "rail";
  const compatible = (a, b) => walkable(a) === walkable(b);
  for (let round = 0; round < 3; round++, yield) for (const [si, g] of segs.entries()) {
    if (g.merged) continue;
    for (const [side, e] of [[0, 0], [1, g.N - 1]]) {
      const ge = gAt(g.xs[e], g.ys[e]);
      const free = side ? g.free1 : g.free0;
      if (free && Math.abs(g.deck[e] - ge) < 0.3) continue;            // it lands on the street
      let best = null;
      near(g.xs[e], g.ys[e], ([ti, m]) => {
        const t = segs[ti]; if (ti === si || t.merged || !compatible(g, t)) return;
        const d = Math.hypot(t.xs[m] - g.xs[e], t.ys[m] - g.ys[e]);
        if (d > Math.max(t.out[0][m], t.out[1][m]) + 1) return;
        const dz = t.deck[m] - g.deck[e];
        if (Math.abs(dz) > 4) return;                                   // passes over or under it
        if (!best || Math.abs(dz) < Math.abs(best.dz) - 0.01 || (Math.abs(dz - best.dz) < 0.01 && d < best.d)) best = { ti, m, dz, d };
      });
      if (!best) continue;
      joints[si][side] = [best.ti, best.m];
      if (Math.abs(best.dz) < 0.05) continue;
      const t = segs[best.ti], gm = !!g.measured && g.mz[e] != null, tm = !!t.measured && t.mz[best.m] != null;
      const L = Math.min(30, Math.max(10, 8 * Math.abs(best.dz)));
      // Neither measured: where the two end together the lower comes up to the higher (a walkway meets a skywalk at
      // the skywalk's floor, and nothing under either loses its head room); where this end lies along the other deck,
      // that one runs through and this one comes to it.
      const tEnd = t.s[best.m] < 6 || t.len - t.s[best.m] < 6;
      const moveT = gm && !tm ? true : !gm && tm ? false : gm && tm ? false : tEnd && best.dz < 0;
      if (moveT) bump(t, sAt(t, best.m), -best.dz, Math.min(L, Math.max(5, t.len)));
      else bump(g, sAt(g, e), best.dz, Math.min(L, Math.max(5, g.len)));
    }
  }
  // Ends left hanging in the air (OSM maps lifts, stair landings and the odd stub as bridge ways): an end that meets
  // no deck, no street and no building is carried on to another walkway's edge within 6 m (at that walkway's height),
  // and a piece under 60 m with an end still hanging 2.5 m or more over the ground, or a footway lying along another
  // deck (a second copy of part of the Goodwill Bridge 11 m over it), is dropped. Any other end that hangs less than
  // 2.5 m over the ground comes down to it.
  const kindAt = (x, y) => S.kind[cellOf(x, y)];
  const inBuilding = (x, y) => { for (const [dx, dy] of [[0, 0], [S.DX, 0], [-S.DX, 0], [0, S.DX], [0, -S.DX]]) if (kindAt(x + dx, y + dy) === KIND.BUILDING) return true; return false; };
  const offTile = (x, y) => Math.abs(x - ox) > hx || Math.abs(y - oz) > hz;
  const onDeck = (g, si, e, tol) => {
    let hit = false;
    near(g.xs[e], g.ys[e], ([ti, m]) => {
      const t = segs[ti]; if (hit || ti === si || t.merged || !compatible(g, t)) return;
      if (Math.hypot(t.xs[m] - g.xs[e], t.ys[m] - g.ys[e]) <= Math.max(t.out[0][m], t.out[1][m]) + 1 && Math.abs(t.deck[m] - g.deck[e]) < tol) hit = true;
    });
    return hit;
  };
  const hangs = (g, si, e) => !offTile(g.xs[e], g.ys[e]) && g.deck[e] - gAt(g.xs[e], g.ys[e]) > 0.3
    && !inBuilding(g.xs[e], g.ys[e]) && !onDeck(g, si, e, 0.3);
  // Add a point at an end of a seg: every per-point array grows.
  const extend = (g, side, x, y, z) => {
    const per = ["xs", "ys", "deck", "Y", "mz", "ground", "wet", "hw"], v = { xs: x, ys: y, deck: z, Y: z * W.vex, mz: null,
      ground: ground(x, y), wet: river(x, y), hw: g.hw[side ? g.N - 1 : 0] };
    for (const p of per) if (g[p]) { const a = Array.from(g[p]); side ? a.push(v[p]) : a.unshift(v[p]); g[p] = p === "hw" ? Float64Array.from(a) : a; }
    g.out = g.out.map(o => { const a = Array.from(o); side ? a.push(o[side ? o.length - 1 : 0]) : a.unshift(o[0]); return Float64Array.from(a); });
    g.N++; const s = [0]; for (let k = 1; k < g.N; k++) s.push(s[k - 1] + Math.hypot(g.xs[k] - g.xs[k - 1], g.ys[k] - g.ys[k - 1]));
    g.s = s; g.len = s[g.N - 1];
  };
  const dropped = [], carried = [];
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged || !walkable(g)) continue;
    for (const side of [0, 1]) {
      const e = side ? g.N - 1 : 0;
      if (!hangs(g, si, e)) continue;
      let best = null;
      near(g.xs[e], g.ys[e], ([ti, m]) => {
        const t = segs[ti]; if (ti === si || t.merged || !walkable(t)) return;
        const [tx, ty] = dirOf(t, m), ax = g.xs[e] - t.xs[m], ay = g.ys[e] - t.ys[m];
        if (Math.abs(ax * tx + ay * ty) > 3) return;
        const off = -ax * ty + ay * tx, sd = off >= 0 ? 0 : 1, edge = t.out[sd][m], gap = Math.abs(off) - edge;
        if (gap > 6 || Math.abs(t.deck[m] - g.deck[e]) > 4) return;
        const score = Math.max(0, gap) + Math.abs(t.deck[m] - g.deck[e]);
        if (!best || score < best.score) {
          const sg = sd ? -1 : 1, inset = Math.max(0, edge - 0.3);
          best = { score, gap, z: t.deck[m], x: t.xs[m] - ty * inset * sg, y: t.ys[m] + tx * inset * sg };
        }
      });
      if (!best) continue;
      if (best.gap > 0.2) extend(g, side, best.x, best.y, best.z);
      const e2 = side ? g.N - 1 : 0, dz = best.z - g.deck[e2];
      if (Math.abs(dz) > 0.02) bump(g, g.s[e2], dz, Math.min(Math.max(10, 8 * Math.abs(dz)), Math.max(5, g.len)));
      carried.push([Math.round(g.xs[e2]), Math.round(g.ys[e2]), +best.gap.toFixed(1)]);
    }
  }
  grid.clear(); segs.forEach((g, si) => { if (!g.merged) for (let k = 0; k < g.N; k++) put(g.xs[k], g.ys[k], [si, k]); });
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged || !walkable(g)) continue;
    const h0 = hangs(g, si, 0), h1 = hangs(g, si, g.N - 1);
    // Along another deck: most of its points on that deck's surface, running the same way.
    let along = 0;
    for (let k = 0; k < g.N; k++) {
      let on = false; const [dx, dy] = dirOf(g, k);
      near(g.xs[k], g.ys[k], ([ti, m]) => {
        const t = segs[ti]; if (on || g.kind !== "foot" || ti === si || t.merged || !walkable(t) || t.len < g.len) return;
        const [tx, ty] = dirOf(t, m), ax = g.xs[k] - t.xs[m], ay = g.ys[k] - t.ys[m];
        if (Math.abs(tx * dx + ty * dy) > 0.9 && Math.abs(ax * tx + ay * ty) < 3 && Math.abs(-ax * ty + ay * tx) < Math.max(t.out[0][m], t.out[1][m])) on = true;
      });
      if (on) along++;
    }
    const high = e => g.deck[e] - gAt(g.xs[e], g.ys[e]) >= 2.5;
    if ((g.len < 60 && ((h0 && high(0)) || (h1 && high(g.N - 1)))) || (g.len < 60 && along >= 0.8 * g.N)) {
      g.merged = g.dropped = true; dropped.push([Math.round(g.xs[0]), Math.round(g.ys[0]), Math.round(g.len), g.kind]); continue;
    }
    for (const [side, h] of [[0, h0], [1, h1]]) {
      const e = side ? g.N - 1 : 0, d = g.deck[e] - gAt(g.xs[e], g.ys[e]);
      if (h && d > 0 && d < 2.5) bump(g, g.s[e], -(d + 0.03), Math.min(Math.max(10, 8 * d), g.len));
    }
  }
  // Pieces dropped by hand (junctions.js DROP_ENDS): a short walkway with an end at a listed point.
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged || g.len >= 60) continue;
    if (DROP_ENDS.some(([x, y]) => [0, g.N - 1].some(e => Math.hypot(g.xs[e] - x, g.ys[e] - y) < 3))) {
      g.merged = g.dropped = true; dropped.push([Math.round(g.xs[0]), Math.round(g.ys[0]), Math.round(g.len), g.kind, "by hand"]);
    }
  }
  // A road branch that runs beside another road deck at its level the whole way (Victoria Bridge's bus lane leaving
  // the busway at its South Brisbane end) is one deck with it: two slabs overlapping read as a jumble of parapets and
  // asphalt. The longer deck widens on that side over the branch (`hwS`: its roadway's half width each side), and
  // the branch isn't drawn.
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged || g.kind !== "road" || g.len >= 120) continue;
    const hits = []; let host = -1;
    for (let k = 0; k < g.N; k++) {
      let best = null;
      near(g.xs[k], g.ys[k], ([ti, m]) => {
        const t = segs[ti]; if (ti === si || t.merged || t.kind !== "road" || t.len <= g.len || (host >= 0 && ti !== host)) return;
        const [tx, ty] = dirOf(t, m), [dx, dy] = dirOf(g, k), ax = g.xs[k] - t.xs[m], ay = g.ys[k] - t.ys[m];
        if (Math.abs(tx * dx + ty * dy) < 0.9 || Math.abs(ax * tx + ay * ty) > 3 || Math.abs(t.deck[m] - g.deck[k]) > 1) return;
        const off = -ax * ty + ay * tx;
        if (Math.abs(off) > t.hw[m] + g.hw[k] + 0.5) return;
        if (!best || Math.abs(ax * tx + ay * ty) < best.al) best = { ti, m, off, al: Math.abs(ax * tx + ay * ty) };
      });
      if (best) { host = best.ti; hits.push([k, best]); }
    }
    if (host < 0 || hits.length < 0.9 * g.N) continue;
    const t = segs[host];
    t.hwS ??= [Float64Array.from(t.hw), Float64Array.from(t.hw)];
    const want = [new Float64Array(t.N), new Float64Array(t.N)];
    for (const [k, { m, off }] of hits) { const sd = off >= 0 ? 0 : 1; want[sd][m] = Math.max(want[sd][m], Math.abs(off) + g.hw[k]); }
    for (const sd of [0, 1]) {
      const ks = []; for (let m = 0; m < t.N; m++) if (want[sd][m] > 0) ks.push(m);
      if (!ks.length) continue;
      const a = ks[0], b = ks[ks.length - 1];
      for (let m = a; m <= b; m++) if (!want[sd][m]) want[sd][m] = want[sd][m - 1];
      // Eased in over 15 m before the branch leaves.
      for (let m = 0; m < t.N; m++) {
        let w = want[sd][m];
        if (!w) { const d = Math.min(Math.abs(t.s[m] - t.s[a]), Math.abs(t.s[m] - t.s[b])); if (d < 15) { const u = d / 15; w = t.hw[m] + (want[sd][d === Math.abs(t.s[m] - t.s[a]) ? a : b] - t.hw[m]) * (1 - u * u * (3 - 2 * u)); } }
        if (w > t.hwS[sd][m]) { const add = w - t.hwS[sd][m]; t.hwS[sd][m] = w; t.out[sd][m] = Math.max(t.out[sd][m] + add, w); }
      }
    }
    g.merged = g.dropped = true; dropped.push([Math.round(g.xs[0]), Math.round(g.ys[0]), Math.round(g.len), g.kind, "into " + [...t.chain.names].join("/")]);
  }
  // Stairs laid by hand (junctions.js HAND_STAIRS), and by rule where a footbridge has to stay up over a street (staysUp): from a raised walkway's end
  // down to the ground.
  const handStairs = [];
  for (const { at: [hx0, hy0], w, dir, rise = 0.17, tread = 0.3 } of [...HAND_STAIRS, ...flights]) { yield;
    let best = null;
    for (const [si, g] of segs.entries()) {
      if (g.merged || g.kind === "rail") continue;
      // From a walkway's end, or (given a heading) from anywhere along one.
      for (let e = 0; e < g.N; e++) {
        if (!dir && e !== 0 && e !== g.N - 1) continue;
        const d = Math.hypot(g.xs[e] - hx0, g.ys[e] - hy0); if (d < 4 && (!best || d < best.d)) best = { g, e, d };
      }
    }
    if (!best) continue;
    const { g, e } = best, q = e === g.N - 1 ? g.N - 2 : e + 1, top = g.deck[e];
    const L0 = Math.hypot(g.xs[e] - g.xs[q], g.ys[e] - g.ys[q]) || 1;
    const [ux, uy] = dir ? [dir[0] / Math.hypot(...dir), dir[1] / Math.hypot(...dir)] : [(g.xs[e] - g.xs[q]) / L0, (g.ys[e] - g.ys[q]) / L0];
    let x0 = dir ? hx0 : g.xs[e], y0 = dir ? hy0 : g.ys[e];
    // Given a heading, the flight starts where that heading leaves the walkway's edge, so it doesn't run its side walls
    // across the walkway, and the walkway's parapet opens to it (another deck ending at the edge, below).
    if (dir) for (let v = 0; v < 12; v += 0.1) {
      const x = hx0 + ux * v, y = hy0 + uy * v;
      let m = 0, dm = Infinity;
      for (let k = 0; k < g.N; k++) { const d = Math.hypot(g.xs[k] - x, g.ys[k] - y); if (d < dm) { dm = d; m = k; } }
      const [tx, ty] = dirOf(g, m), off = (x - g.xs[m]) * -ty + (y - g.ys[m]) * tx;
      if (Math.abs(off) > g.out[off > 0 ? 0 : 1][m] || dm > Math.max(g.out[0][m], g.out[1][m]) + 2) { x0 = x - ux * 0.3; y0 = y - uy * 0.3; break; }   // overlapping the edge a little: no gap
    }
    let flight = null, why = null;
    for (const turn of dir ? [0] : [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, Math.PI / 2, -Math.PI / 2]) {
      const c = Math.cos(turn), sn = Math.sin(turn), dx = ux * c - uy * sn, dy = ux * sn + uy * c;
      // Down at 0.17 in 0.3 until the flight meets the ground, through no building, river or other deck's span.
      let ok = true, len = 0;
      for (let v = 0.5; v < 60; v += 0.5) {
        const x = x0 + dx * v, y = y0 + dy * v, k = kindAt(x, y);
        if (k === KIND.BUILDING || k === KIND.CHANNEL || offTile(x, y)) { ok = false; why = ["blocked", +x.toFixed(1), +y.toFixed(1), k]; break; }
        if (v < 2) continue;                                            // still on the walkway it leaves
        for (const sd of [-1, 1]) if (kindAt(x - dy * sd * w / 2, y + dx * sd * w / 2) === KIND.BUILDING) ok = false;
        if (!ok) break;
        if (top - v * rise / tread <= gAt(x, y) + 0.05) { len = v; break; }
      }
      if (ok && len > 0) { flight = { dx, dy, len }; break; }
    }
    if (!flight) { handStairs.push(["failed", hx0, hy0, +x0.toFixed(1), +y0.toFixed(1), why]); continue; }
    const n = Math.max(2, Math.ceil(flight.len / 2) + 1), xs = [], ys = [], ss = [], deck = [];
    for (let i = 0; i < n; i++) {
      const v = flight.len * i / (n - 1); xs.push(x0 + flight.dx * v); ys.push(y0 + flight.dy * v); ss.push(v);
      deck.push(top + (gAt(x0 + flight.dx * flight.len, y0 + flight.dy * flight.len) - top) * i / (n - 1));
    }
    const st = { chain: { names: new Set(), w, kind: "foot" }, xs, ys, s: ss, N: n, len: flight.len, deck, Y: deck.map(v => v * W.vex), w, kind: "foot",
      mz: deck, stair: true, hw: new Float64Array(n).fill(w / 2) };
    st.out = [Float64Array.from(st.hw), Float64Array.from(st.hw)];
    segs.push(st); handStairs.push([Math.round(x0), Math.round(y0), +flight.len.toFixed(1), +(top - deck[n - 1]).toFixed(1)]);
    const si = segs.length - 1; for (let k = 0; k < n; k++) put(xs[k], ys[k], [si, k]);
  }
  bridgeAudit.handStairs = handStairs;
  bridgeAudit.dropped = dropped; bridgeAudit.carried = carried;
  // A free end within 1.5 m of the street under it meets the street flush (just under the drawn ground), easing over
  // its last 10 m: run again here, since levelling and joining can move an end after pass 3 brought it down. And
  // nowhere does a deck go below the drawn ground (a footbridge by Roma Street dived 9 m into it).
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged) continue;
    for (const [side, e] of [[0, 0], [1, g.N - 1]]) {
      // Two walkways that only meet each other at their ends (the City Botanic Gardens Riverwalk's two arms) land
      // there together, as a free end would.
      // So do two that run side by side to the street (Victoria Bridge's busway carriageways at North Quay): one end
      // joined within 10 m of the other's free end.
      const j = joints[si]?.[side], t = j && segs[j[0]], live = t && !t.merged;
      const endToEnd = live && (j[1] <= 1 || j[1] >= t.N - 2 || (t.s[j[1]] < 10 && t.free0) || (t.len - t.s[j[1]] < 10 && t.free1));
      if (j ? !endToEnd : !(side ? g.free1 : g.free0)) continue;
      const ge = gAt(g.xs[e], g.ys[e]), d = g.deck[e] - ge;
      if (!(d > 0.01 && d < 1.5)) continue;
      bump(g, g.s[e], -(d + 0.03), Math.min(10, g.len));
    }
    for (let k = 0; k < g.N; k++) {
      const lift = gAt(g.xs[k], g.ys[k]) - 0.05 - g.deck[k];
      if (lift > 0) { g.deck[k] += lift; g.Y[k] += lift * W.vex; }
    }
  }
  // Rail tracks side by side. OSM maps each track on its own line, and their decks, measured or not, stood at
  // different heights overlapping by 2–2.5 m (South Brisbane), a stack of slabs. Where tracks run parallel with
  // their decks touching (up to 10 m apart), each point takes the mean of its own height and theirs, easing back to
  // its own over 15 m past the shared run and to nothing at the piece's ends; where either stands within 1.5 m of the ground (a track diving to grade
  // or into a cutting) or they are more than 3 m apart in height (one passing over the other), each keeps its own.
  // The parapet between them opens below, so they read as one deck.
  const railShared = [];
  // A short rail bridge (under 60 m: South Brisbane's over the streets) runs straight from end to end, as track
  // does: the survey under it read kerbs and the street, and its decks sagged 1–2 m between their ends.
  for (const g of segs) { yield;
    if (g.merged || g.kind !== "rail" || g.len >= 60 || g.N < 3) continue;
    // An end left hanging over the ground takes the height of the end of the track beside it (within 12 m) that
    // sits nearer the ground: the tracks leave a bridge together.
    const endZ = e => {
      const z = g.deck[e], hang = z - gAt(g.xs[e], g.ys[e]); if (hang < 0.3) return z;
      let best = z, bh = hang;
      for (const t of segs) {
        if (t === g || t.merged || t.kind !== "rail") continue;
        for (const m of [0, t.N - 1]) {
          if (Math.hypot(t.xs[m] - g.xs[e], t.ys[m] - g.ys[e]) > 12 || Math.abs(t.deck[m] - z) > 3) continue;
          const h = t.deck[m] - gAt(t.xs[m], t.ys[m]); if (Math.abs(h) < bh) { bh = Math.abs(h); best = t.deck[m]; }
        }
      }
      return best;
    };
    const z0 = endZ(0), z1 = endZ(g.N - 1);
    g.deck[0] = z0; g.Y[0] = z0 * W.vex; g.deck[g.N - 1] = z1; g.Y[g.N - 1] = z1 * W.vex;
    for (let k = 1; k < g.N - 1; k++) {
      const z = z0 + (z1 - z0) * g.s[k] / g.len, d = Math.max(z, gAt(g.xs[k], g.ys[k]) + 0.3) - g.deck[k];
      g.deck[k] += d; g.Y[k] += d * W.vex;
    }
  }
  const railTarget = segs.map((g, si) => {
    if (g.merged || g.kind !== "rail") return null;
    const tgt = new Float64Array(g.N).fill(NaN);
    for (let k = 0; k < g.N; k++) {
      if (g.deck[k] < gAt(g.xs[k], g.ys[k]) + 1.5) continue;
      const [dx, dy] = dirOf(g, k), seen = new Map();
      near(g.xs[k], g.ys[k], ([ti, m]) => {
        if (ti === si) return; const t = segs[ti]; if (t.merged || t.kind !== "rail") return;
        const [tx, ty] = dirOf(t, m); if (Math.abs(tx * dx + ty * dy) < 0.97) return;
        const ex = t.xs[m] - g.xs[k], ey = t.ys[m] - g.ys[k], lat = Math.abs(ex * -dy + ey * dx), along = Math.abs(ex * dx + ey * dy);
        if (lat > Math.min(10, g.hw[k] + t.hw[m] + 0.5) || Math.abs(t.deck[m] - g.deck[k]) > 3 || t.deck[m] < gAt(t.xs[m], t.ys[m]) + 1.5) return;
        if (!seen.has(ti) || along < seen.get(ti)[0]) seen.set(ti, [along, t.deck[m]]);
      });
      let sum = g.deck[k], n = 1;
      for (const [along, z] of seen.values()) if (along < 3.5) { sum += z; n++; }
      if (n > 1) tgt[k] = sum / n;
    }
    return tgt;
  });
  for (const [si, g] of segs.entries()) { yield;
    const tgt = railTarget[si]; if (!tgt) continue;
    const delta = new Float64Array(g.N);
    let any = 0;
    for (let k = 0; k < g.N; k++) {
      if (!Number.isNaN(tgt[k])) { delta[k] = tgt[k] - g.deck[k]; any++; continue; }
      let best = 0, bw = 0;
      for (let j = 0; j < g.N; j++) {
        if (Number.isNaN(tgt[j])) continue;
        const u = Math.abs(g.s[j] - g.s[k]) / 15; if (u >= 1) continue;
        const w = 1 - u * u * (3 - 2 * u); if (w > bw) { bw = w; best = (tgt[j] - g.deck[j]) * w; }
      }
      delta[k] = best;
    }
    if (!any) continue;
    let most = 0;
    // Each end keeps its height (it meets the track beyond, or the ground), the change easing in over 10 m.
    for (let k = 0; k < g.N; k++) {
      const u = Math.min(1, g.s[k] / 10, (g.len - g.s[k]) / 10), d = delta[k] * u * u * (3 - 2 * u);
      g.deck[k] += d; g.Y[k] += d * W.vex; most = Math.max(most, Math.abs(d));
    }
    railShared.push([Math.round(g.xs[0]), Math.round(g.ys[0]), [...g.chain.names].join("/") || "rail", any, +most.toFixed(2)]);
  }
  bridgeAudit.railShared = railShared;
  bridgeAudit.joints = joints;
  roadHeights();

  // Gaps beside a road deck at its own level. OSM maps each carriageway on its own line, and the drawn decks don't
  // reach each other where the real roads run edge to edge: by North Quay the Riverside Expressway, its on-ramp and
  // the ramp's start at grade are one paved surface (the 2022 photo), but the gaps between them showed the riverbank
  // under the viaduct, flooded, like a sunken road. Each gap is paved flush, as road: up to GORE between any two
  // road decks at one level, and up to WIDE within a ramp's first 80 m from the street it starts at (to a deck, or
  // to the at-grade road it starts from), there only where the ground between falls away, so twin viaducts over
  // the bank keep their gap. Always to the nearer edge of the other road, never over a building or the river.
  // Neither deck keeps a parapet along it, and its edge line there is white, not the viaduct's yellow (deckMarks).
  const islands = [], fills = []; bridgeAudit.islands = islands;   // fills: each piece's corners (local), for piers   // [x, y, gap] per 5 m of fill drawn, for console checks
  const strips = [], GORE = 6, WIDE = 16, TAPER = 4, gored = segs.map(g => [new Uint8Array(g.N), new Uint8Array(g.N)]), gp = [], gc = [];
  const gq = (p0, p1, p2, p3, c) => { gp.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3); for (let i = 0; i < 6; i++) gc.push(c.r, c.g, c.b); };
  // A level quad facing up (sky > 0) or down, whichever way its corners were given.
  const flat = (p0, p1, p2, p3, c, sky) => {
    const ny = (p1[2] - p0[2]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[2] - p0[2]);
    if ((ny > 0) === (sky > 0)) gq(p0, p1, p2, p3, c); else gq(p3, p2, p1, p0, c);
  };
  const fillable = (ex, ey, a, fx, fy, b, pit) => {
    const n = Math.max(2, Math.ceil(Math.hypot(fx - ex, fy - ey))); let drop = 0;
    for (let q = 1; q < n; q++) {
      const u = q / n, x = ex + (fx - ex) * u, y = ey + (fy - ey) * u, c = cellOf(x, y);
      if (S.kind[c] === KIND.BUILDING || S.kind[c] === KIND.CHANNEL) return false;
      drop = Math.max(drop, a + (b - a) * u - groundCell(c));
    }
    return !pit || drop > 1.5;
  };
  const footAt = (x, y, z) => { let hit = false; nearS(x, y, ([sx, sy, hw, gz]) => { if (!hit && Math.hypot(sx - x, sy - y) < hw + 1 && Math.abs(gz - z) < 1.3) hit = true; }); return hit; };
  const foot = segs.map(g => g.merged || g.kind !== "road" ? [false, false] : [footAt(g.xs[0], g.ys[0], g.deck[0]), footAt(g.xs[g.N - 1], g.ys[g.N - 1], g.deck[g.N - 1])]);
  const nearFoot = (si, k) => { const g = segs[si]; return (foot[si][0] && g.s[k] < 80) || (foot[si][1] && g.len - g.s[k] < 80); };
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged || g.kind !== "road") continue;
    for (const side of [0, 1]) {
      const sg = side ? -1 : 1, pairs = new Array(g.N).fill(null);
      for (let k = 0; k < g.N; k++) {
        const [dx, dy] = dirOf(g, k), o = g.out[side][k], ex = g.xs[k] - dy * o * sg, ey = g.ys[k] + dx * o * sg;
        // Out across from this edge, to the other road's edge on the line through this point (along that road).
        const across = (cx, cy, tx, ty, h) => {
          const nx = -ty, ny = tx, d = (ex - cx) * nx + (ey - cy) * ny, sd = d >= 0 ? 1 : -1;   // the near edge
          let fx = cx + nx * h * sd, fy = cy + ny * h * sd;
          const al = (fx - ex) * dx + (fy - ey) * dy, td = tx * dx + ty * dy;
          fx -= al / td * tx; fy -= al / td * ty;
          const gap = (fx - ex) * -dy * sg + (fy - ey) * dx * sg;                 // out on this side, positive
          return { fx, fy, gap, al, s2: sd > 0 ? 0 : 1 };
        };
        let best = null, bd = WIDE;
        near(ex - dy * sg * 4, ey + dx * sg * 4, ([ti, m]) => {
          const t = segs[ti];
          if (ti === si || t.merged || t.kind !== "road") return;
          const [tx, ty] = dirOf(t, m); if (Math.abs(tx * dx + ty * dy) < 0.94) return;          // within 20° of parallel
          const side2 = ((g.xs[k] - t.xs[m]) * -ty + (g.ys[k] - t.ys[m]) * tx) >= 0 ? 0 : 1;
          const a = across(t.xs[m], t.ys[m], tx, ty, t.out[side2][m]);
          if (a.gap < 0.05 || a.gap >= bd || Math.abs(a.al) > 3.5) return;
          const wide = a.gap >= GORE; if (wide && !(nearFoot(si, k) || nearFoot(ti, m))) return;
          if (Math.abs(t.Y[m] - g.Y[k]) > (wide ? 1.3 : 0.8)) return;
          if (!fillable(ex, ey, g.deck[k], a.fx, a.fy, t.deck[m], wide)) return;
          bd = a.gap; best = { ti, m, s2: side2, fx: a.fx, fy: a.fy, gap: a.gap, y: t.Y[m] };
        });
        // Or the at-grade road a ramp starts from, on its fill beside this deck: within 80 m of the ramp's foot.
        nearS(ex - dy * sg * 5, ey + dx * sg * 5, ([x, y, hw, gz, tx, ty, ramp]) => {
          if (!(ramp < 80) || Math.abs(gz - g.deck[k]) > 1.3 || Math.abs(tx * dx + ty * dy) < 0.9) return;   // within 25°
          const a = across(x, y, tx, ty, hw);
          if (a.gap < 0.05 || a.gap >= bd || Math.abs(a.al) > 2) return;
          if (!fillable(ex, ey, g.deck[k], a.fx, a.fy, gz, true)) return;
          // Paved level to the street's middle, at its height there: the ground mesh slopes off the street's
          // edge toward the bank, and paving to the edge tilted with it.
          const c = across(x, y, tx, ty, 0);
          bd = a.gap; best = { ti: -1, fx: c.fx, fy: c.fy, gap: a.gap, y: gz * W.vex + 0.03 };
        });
        if (!best) continue;
        gored[si][side][k] = 1;
        if (best.ti >= 0) {
          const { ti, m, s2 } = best;
          gored[ti][s2][m] = 1; if (m > 0) gored[ti][s2][m - 1] = 1; if (m < segs[ti].N - 1) gored[ti][s2][m + 1] = 1;
          if (si > ti) continue;                                   // drawn once, from the lower-numbered deck
        }
        pairs[k] = [ex - ox, ey - oz, g.Y[k], best.fx - ox, best.fy - oz, best.y, best.gap];
      }
      // Each end tucked 0.1 m under the road it meets, so no hairline shows the ground between.
      for (const a of pairs) if (a) {
        const L = Math.hypot(a[3] - a[0], a[4] - a[1]) || 1, ux = (a[3] - a[0]) / L * 0.1, uz = (a[4] - a[1]) / L * 0.1;
        a[0] -= ux; a[1] -= uz; a[3] += ux; a[4] += uz;
      }
      strips.push({ si, g, pairs });
    }
  }
  // Where the paving ends along the road (the two part, or the ramp is far enough from its foot) it narrows to a point at this
  // deck's edge over its last TAPER steps, as a gore does, with a kerb along the slant: it used to stop in one straight cut
  // across the footpath, through trees and beds. Not at a deck's own end (the next road carries on), nor where another deck or
  // strip carries on beyond it at the same level: there the cut lies on road and never shows.
  const overRoad = (si, x, y, h) => { let on = false; near(x, y, ([ti, m]) => { const t = segs[ti]; if (ti !== si && !t.merged && t.kind === "road" && Math.abs(t.Y[m] - h) < 0.8 && Math.hypot(t.xs[m] - x, t.ys[m] - y) < Math.max(t.out[0][m], t.out[1][m])) on = true; }); return on; };
  const quadAt = (P, k) => { const p = P[k], q = P[k + 1]; return p && q ? [[p[0], p[1]], [q[0], q[1]], [q[3], q[4]], [p[3], p[4]]] : null; };
  const ends = P => { const out = []; for (let k = 0; k < P.length; k++) if (P[k] && !P[k - 1]) { let e = k; while (P[e + 1]) e++; out.push([k, e]); k = e; } return out; };
  // Whether a strip other than st covers a point (its last `skip` steps aside), x, z in world metres.
  const onStrip = (st, x, z, h, skip) => strips.some(o => o !== st && ends(o.pairs).some(([k, e]) => { for (let q = k + (k ? skip : 0); q < e - (e < o.g.N - 1 ? skip : 0); q++) { const Q = quadAt(o.pairs, q); if (Math.abs(o.pairs[q][2] - h) < 0.8 && inQuad(x, z, Q)) return true; } return false; }));
  const cuts = [];
  for (const st of strips) for (const [k, e] of ends(st.pairs)) for (const [end, dir] of [[k, 1], [e, -1]]) { yield;
    const { si, g, pairs } = st, z = pairs[end];
    if (end === 0 || end === g.N - 1 || z[6] < 2.5 || e === k) continue;
    const [dx, dy] = dirOf(g, end); let on = false;
    for (const u of [0.5, 0.75]) for (const w of [1.5, 5]) { const x = z[0] + (z[3] - z[0]) * u - dx * dir * w, y = z[1] + (z[4] - z[1]) * u - dy * dir * w; on ||= overRoad(si, x + ox, y + oz, z[2]) || onStrip(st, x, y, z[2], TAPER); }
    if (!on) cuts.push([st, end, dir, Math.min(TAPER, Math.max(1, (e - k) >> 1))]);
  }
  for (const [st, end, dir, m] of cuts) { yield;
    st.slant ||= new Uint8Array(st.g.N);
    for (let q = 0; q < m; q++) {
      const p = st.pairs[end + dir * q]; for (const c of [0, 1, 2]) p[3 + c] = p[c] + (p[3 + c] - p[c]) * q / m;
      st.slant[Math.min(end + dir * q, end + dir * (q + 1))] = 1;
    }
  }
  for (const st of strips) { yield;
    const { si, g, pairs } = st;
    {
      for (let k = 0; k + 1 < g.N; k++) {
        const a = pairs[k], b = pairs[k + 1]; if (!a || !b) continue;
        if (st.slant?.[k]) {
          const L = Math.hypot(b[3] - a[3], b[4] - a[4]) || 1, ix = (a[0] + b[0] - a[3] - b[3]) / 2, iz = (a[1] + b[1] - a[4] - b[4]) / 2, il = Math.hypot(ix, iz) || 1, w = 0.3;
          const at = (p, h, i) => [p[3] + ix / il * i, p[5] + h, p[4] + iz / il * i], mx = (a[3] + b[3]) / 2 - ix / il * 0.8, mz = (a[4] + b[4]) / 2 - iz / il * 0.8;
          if (L > 0.5 && !overRoad(si, mx + ox, mz + oz, a[5]) && !onStrip(st, mx, mz, a[5], 0)) { gq(at(a, -1.6, 0), at(b, -1.6, 0), at(b, 0.15, 0), at(a, 0.15, 0), SIDE); flat(at(a, 0.15, 0), at(b, 0.15, 0), at(b, 0.15, w), at(a, 0.15, w), SIDE, 1); gq(at(a, 0, w), at(b, 0, w), at(b, 0.15, w), at(a, 0.15, w), SIDE); }
        }
        islands.push([Math.round(a[0] + ox), Math.round(a[1] + oz), +a[6].toFixed(1)]);
        fills.push([[a[0] + ox, a[1] + oz], [b[0] + ox, b[1] + oz], [b[3] + ox, b[4] + oz], [a[3] + ox, a[4] + oz]]);
        walkDeck.pieces.push({ q: true, stand: true, x: [a[0], b[0], b[3], a[3]], z: [a[1], b[1], b[4], a[4]], y: [a[2], b[2], b[5], a[5]], under: THICK, name: "" });
        const P = (p, h) => [p[0], p[2] + h, p[1]], Q = (p, h) => [p[3], p[5] + h, p[4]];
        flat(P(a, 0.005), P(b, 0.005), Q(b, 0.005), Q(a, 0.005), TOP.road, 1);
        flat(P(a, -THICK), P(b, -THICK), Q(b, -THICK), Q(a, -THICK), UNDER, -1);
      }
    }
  }
  // A hole the rules leave, 6 m by 5 on the ramp beside the Kurilpa Bridge, where one strip starts and the next has ended: paved by hand
  // (its corners [x, z, height], world metres, read off the drawn decks round it).
  for (const c of PATCHES) { yield;
    const P = (q, h) => [q[0], (q[2] + h) * W.vex, q[1]];
    flat(...c.map(q => P(q, -0.012)), TOP.road, 1); flat(...c.map(q => P(q, -THICK)), UNDER, -1);
    fills.push(c.map(([x, z]) => [x + ox, z + oz]));
    walkDeck.pieces.push({ q: true, stand: true, x: c.map(q => q[0]), z: c.map(q => q[1]), y: c.map(q => q[2] * W.vex), under: THICK, name: "" });
  }
  gapPaving = fills.map(f => f.map(([x, y]) => [x - ox, y - oz]));
  gapBoxes = gapPaving.map(f => { const X = f.map(p => p[0]), Z = f.map(p => p[1]); return [Math.min(...X), Math.min(...Z), Math.max(...X), Math.max(...Z)]; });
  if (gp.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(gp, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(gc, 3));
    geo.computeVertexNormals(); parts.push(geo);
  }
  for (const [si, g] of segs.entries()) { yield;
    if (g.merged) continue;
    g.wall = [new Uint8Array(g.N).fill(1), new Uint8Array(g.N).fill(1)];
    const cutAt = [];
    for (let k = 0; k < g.N; k++) {
      const [dx, dy] = dirOf(g, k);
      for (const side of [0, 1]) {
        const sg = side ? -1 : 1, o = g.out[side][k] + 0.3, ex = g.xs[k] - dy * o * sg, ey = g.ys[k] + dx * o * sg;
        let open = false, cut = false;
        near(ex, ey, ([ti, m]) => {
          if (open || ti === si) return;
          const t = segs[ti]; if (t.merged || Math.abs(t.deck[m] - g.deck[k]) > 1.2) return;
          if (Math.hypot(t.xs[m] - ex, t.ys[m] - ey) > Math.max(t.out[0][m], t.out[1][m]) + 0.5) return;
          const [tx, ty] = dirOf(t, m), end = t.s[m] < 10 || t.len - t.s[m] < 10;
          if (end || Math.abs(tx * dx + ty * dy) < 0.94) { open = true; cut ||= t.kind === "road"; }   // the other deck ends here, or crosses at 20° or more
          // or the wall would stand on its roadway (an off-ramp leaving from the expressway's centre line).
          // A footbridge's parapet doesn't stand on another walkway's surface at its level either.
          else if ((t.kind === "rail") === (g.kind === "rail") && Math.abs((ex - t.xs[m]) * -ty + (ey - t.ys[m]) * tx) < Math.max(t.out[0][m], t.out[1][m]) - 0.2) open = true;
        });
        if (!open) nearS(ex, ey, ([x, y, hw, gz]) => { if (!open && Math.hypot(x - ex, y - ey) < hw + 0.5 && Math.abs(gz - g.deck[k]) < 1) open = true; });
        if (open || gored[si][side][k]) g.wall[side][k] = 0;
        if (cut && g.kind === "road") cutAt.push([side, k]);     // a road joins here: the footpath stops for its mouth
      }
    }
    for (const [side, k] of cutAt) g.out[side][k] = g.hw[k];
    // A parapet left standing under 8 m long between openings, or at an open end, is a stub: drop it.
    for (const wl of g.wall) for (let k = 0; k < g.N;) {
      if (!wl[k]) { k++; continue; }
      let e = k; while (e + 1 < g.N && wl[e + 1]) e++;
      if (g.s[e] - g.s[k] < 8 && (k > 0 || e < g.N - 1)) for (let q = k; q <= e; q++) wl[q] = 0;
      k = e + 1;
    }
  }
  // Whether a point (local) lies on the roadway of another road deck than si: where two decks fork from one road
  // (Creek Street and Wickham Terrace off Ann Street), each drops its markings over the other.
  const onOther = si => (x, y) => {
    let hit = false;
    near(x, y, ([ti, m]) => {
      const g = segs[ti]; if (hit || ti === si || g.merged || g.kind !== "road") return;
      const [dx, dy] = dirOf(g, m), ex = x - g.xs[m], ey = y - g.ys[m];
      if (Math.abs(ex * dx + ey * dy) < 2.6 && Math.abs(-ex * dy + ey * dx) < g.hw[m] - 0.1) hit = true;
    });
    return hit;
  };
  // Named river bridges drawn by hand (signature/*.js), each once with all its segments, before the generic piers.
  const clear = [], sigParts = [];
  const drawn = segs.filter(g => !g.merged && !g.stair).map(g => ({ names: g.chain.names, kind: g.kind, w: g.w, xs: g.xs, ys: g.ys,
    s: g.s, Y: g.Y, deck: g.deck, hw: g.hw, wet: g.wet || g.xs.map(() => false), N: g.N, wall: g.wall }));
  signatureInput.length = 0; signatureInput.push(...drawn);
  for (const sig of SIGNATURES) { yield;
    const mine = drawn.filter(g => sig.match(g.names));
    if (!mine.length) continue;
    try {
      const r = sig.build({ segs: mine, all: drawn, ox, oz, hx, hz, groundY: (x, y) => ground(x, y) * W.vex });
      parts.push(...r.parts); sigParts.push(...r.parts); clear.push(...(r.clear || []));
      const name = [...mine[0].names].find(n => /bridge/i.test(n)) || "";
      for (const o of r.roofs || []) { const key = cellKey(Math.floor(o[0] / 10), Math.floor(o[1] / 10)); if (!roofed.has(key)) roofed.set(key, []); roofed.get(key).push(o); }
      for (const o of r.floors || []) walkDeck.pieces.push({ q: true, stand: true, name, ...o });
      for (const o of r.blocks || []) walkDeck.pieces.push({ q: true, stand: false, name, ...o });
    } catch (e) { console.warn("bridge signature failed", e); }
  }
  for (const [si, { chain, xs, ys, s, N, len, Y, merged, out, wall, stair, hw, board }] of segs.entries()) { yield;
    if (merged) continue;
    if (stair) { parts.push(...stairs(xs, ys, s, Y, chain.w, ox, oz)); continue; }
    // The tile is a model on a plinth: decks are cut at its edge, like a model's, rather than reaching out
    // over the floor. Heights come from the whole chain, so the cut part stands where it would.
    const inside = k => Math.abs(xs[k] - ox) <= hx && Math.abs(ys[k] - oz) <= hz;
    for (let k = 0, k0 = -1; k <= N; k++) {
      if (k < N && inside(k)) { if (k0 < 0) k0 = k; continue; }
      if (k0 >= 0 && k - k0 >= 2) {
        const cut = a => a.slice(k0, k), o = out.map(cut), wl = wall.map(cut);
        if (board) parts.push(...boardwalk(cut(xs), cut(ys), cut(s), cut(Y), o, wl, ox, oz, (x, y) => ground(x, y) * W.vex));
        else parts.push(ribbon(cut(xs), cut(ys), cut(Y), cut(hw), chain.kind, ox, oz, o, wl, segs[si].hwS?.map(cut)));
      }
      k0 = -1;
    }
    decks.push({ xs, ys, Y });
    for (let k = 0; k < N; k++) {
      const wx = xs[k] - ox, wz = ys[k] - oz, key = cellKey(Math.floor(wx / 10), Math.floor(wz / 10));
      if (!over.has(key)) over.set(key, []); over.get(key).push([wx, wz, Math.max(out[0][k], out[1][k]) + 3, Y[k] - THICK]);
    }
    // Fittings under the deck (placed once every deck is known, below): every LIGHT_EVERY m, half a spacing in.
    if (!board) {
      const sig = SIGNATURES.some(g => g.match(chain.names)), wide = chain.w >= 12;
      for (let at = LIGHT_EVERY / 2; at < len - 4; at += LIGHT_EVERY) {
        let k = 1; while (k < N - 1 && s[k] < at) k++;
        const t = (at - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1]), dx = xs[k] - xs[k - 1], dy = ys[k] - ys[k - 1], L = Math.hypot(dx, dy) || 1;
        const x = xs[k - 1] + dx * t, y = ys[k - 1] + dy * t, under = Y[k - 1] + (Y[k] - Y[k - 1]) * t - THICK - (sig ? 1.2 : 0) - 0.12;   // under the girders on the expressway
        for (const q of wide ? [-0.25, 0.25] : [0]) lightSpots.push([x - dy / L * q * chain.w, y + dx / L * q * chain.w, under, Math.atan2(dy, dx)]);
      }
    }
    if (chain.kind === "road") { const mk = deckMarks(xs, ys, s, Y, hw, features.roads || [], ox, oz, hx, hz, onOther(si), gored[si]); if (mk) parts.push(mk); }
    // Piers where the deck stands clear of the ground, and not on a road under it: a pier that would stand in a
    // carriageway (the street layout's kerb distance, kerb.js) moves along the deck, up to 12 m, to clear it.
    const pw = Math.min(chain.w * 0.5, 3.5);
    const at0 = at => {
      let k = 1; while (k < N - 1 && s[k] < at) k++;
      const t = (at - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1]);
      return { k, t, x: xs[k - 1] + (xs[k] - xs[k - 1]) * t, y: ys[k - 1] + (ys[k] - ys[k - 1]) * t };
    };
    // A pier may not stand in a street (kerb.js), on another road deck lower down, or on the road paved between
    // two decks: each would put a pillar in the middle of a carriageway.
    const onRoad = ({ k, t, x, y }) => {
      const dx = xs[k] - xs[k - 1], dy = ys[k] - ys[k - 1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
      const top = Y[k - 1] + (Y[k] - Y[k - 1]) * t;
      return [-1, 0, 1].some(q => {
        const px = x + nx * q * (pw / 2 + 0.3), py = y + ny * q * (pw / 2 + 0.3);
        const d = kerbAt(px - ox, py - oz); if (d !== null && d < 0.3) return true;
        let hit = false;
        near(px, py, ([ti, m]) => {
          const o = segs[ti]; if (hit || ti === si || o.merged || o.kind !== "road" || o.Y[m] > top - 2) return;
          const [tx, ty] = dirOf(o, m), ax = px - o.xs[m], ay = py - o.ys[m];
          if (Math.abs(ax * tx + ay * ty) <= 3 && Math.abs(-ax * ty + ay * tx) < Math.max(o.out[0][m], o.out[1][m]) + 0.3) hit = true;
        });
        return hit || fills.some(f => inQuad(px, py, f));
      });
    };
    for (let at = PIER_EVERY / 2; !board && at < len - 6; at += PIER_EVERY) {
      let spot = null;
      for (const d of [0, 2, -2, 4, -4, 6, -6, 8, -8, 10, -10, 12, -12]) {
        if (at + d < 3 || at + d > len - 3) continue;
        const c = at0(at + d); if (!onRoad(c)) { spot = c; break; }
      }
      if (!spot) continue;
      const { k, t, x, y } = spot;
      if (clear.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 < r * r)) continue;   // a named bridge draws its own
      if (Math.abs(x - ox) > hx || Math.abs(y - oz) > hz) continue;
      const top = Y[k - 1] + (Y[k] - Y[k - 1]) * t - THICK, bot = Math.min(ground(x, y), gAt(x, y)) * W.vex - 1;
      if (top - bot < 3) continue;
      const p = new THREE.BoxGeometry(pw, top - bot, 1.6).toNonIndexed();
      p.rotateY(-Math.atan2(ys[k] - ys[k - 1], xs[k] - xs[k - 1]) + Math.PI / 2);
      p.translate(x - ox, (top + bot) / 2, y - oz);
      paint(p, () => PIER);
      p.deleteAttribute("uv");
      parts.push(p);
      landPiers.push([x - ox, y - oz, Math.atan2(ys[k] - ys[k - 1], xs[k] - xs[k - 1]), 1.6, pw]);
    }
  }
  // No retaining wall where a deck passes over the step: the deck carries the road across it.
  const underDeck = (x, y, z) => {
    let hit = false;
    near(x, y, ([si, m]) => {
      const g = segs[si]; if (hit || g.merged) return;
      if (Math.hypot(g.xs[m] - x, g.ys[m] - y) < Math.max(g.out[0][m], g.out[1][m]) + 3 && Math.abs(g.deck[m] - z) < 2.5) hit = true;   // at the upper level
    });
    return hit;
  };
  parts.push(...junctionWalls(ox, oz, underDeck, walkDeck.pieces));
  yield; walkPieces(segs, ox, oz); yield;
  for (const g of segs) { yield;
    if (g.merged || g.stair || g.kind === "rail" || g.N < 2 || g.len < 8) continue;
    let inside = 0; for (let k = 0; k < g.N; k++) if (Math.abs(g.xs[k] - ox) <= hx - 5 && Math.abs(g.ys[k] - oz) <= hz - 5) inside++;
    if (inside < 2) continue;
    const hwL = g.hwS ? g.hwS[0] : g.hw, hwR = g.hwS ? g.hwS[1] : g.hw, mean = a => a.reduce((t, v) => t + v, 0) / a.length;
    const oL = mean(g.out[0]), oR = mean(g.out[1]), hL = mean(hwL), hR = mean(hwR), lanes = [];
    let kerb = 0;
    if (g.kind === "road") {
      if (oL > hL + 0.9) lanes.push([hL + 0.4, oL - 0.4]);
      if (oR > hR + 0.9) lanes.push([-(oR - 0.4), -(hR + 0.4)]);
      kerb = g.board ? 0 : 0.15;
    } else lanes.push([-Math.max(0, oR - 0.45), Math.max(0, oL - 0.45)]);
    if (!lanes.length) continue;
    const xs = Float32Array.from(g.xs, v => v - ox), zs = Float32Array.from(g.ys, v => v - oz), ys = Float32Array.from(g.Y, v => v + kerb * W.vex);
    const down = e => Math.abs(g.deck[e] - ground(g.xs[e], g.ys[e])) < 0.4;
    deckWalks.push({ xs, zs, ys, s: Float32Array.from(g.s), len: g.len, lanes, down: [down(0), down(g.N - 1)], board: !!g.board });
  }
  { const t0 = performance.now(); bridgeAudit.posts = [yield* markPosts(sigParts), Math.round(performance.now() - t0)]; }   // the hand-drawn bridges' masts and posts stop the walker: [cells, ms]
  // The fittings: over land, clear of the ground by 2.4–22 m, with no lower deck between them and it.
  for (const [x, y, under, a] of lightSpots) { yield;
    if (Math.abs(x - ox) > hx || Math.abs(y - oz) > hz || river(x, y)) continue;
    const g = ground(x, y) * W.vex, wx = x - ox, wz = y - oz;
    if (under - g < 2.4 || under - g > 22 || deckOver(wx, wz) < under - 0.5) continue;
    if (deckLights.some(([px, , pz]) => (px - wx) ** 2 + (pz - wz) ** 2 < 36)) continue;   // two decks side by side: one fitting
    deckLights.push([wx, under, wz, g, a]);
  }
  if (deckLights.length) {
    // A slim LED housing (dark grey, merged with the decks) with a lens under it that glows after dark.
    for (const [x, y, z, , a] of deckLights) {
      const h = new THREE.BoxGeometry(1.3, 0.16, 0.42).toNonIndexed();
      h.rotateY(-a); h.translate(x, y + 0.04, z); paint(h, () => HOUSING); h.deleteAttribute("uv"); parts.push(h);
    }
    const lens = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
    lens.colorNode = vec3(0.92, 0.95, 1).mul(uNight.mul(2.6).add(0.18));   // faint by day, bright enough to bloom at night
    lights = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.04, 0.3), lens, deckLights.length);
    const m = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    deckLights.forEach(([x, y, z, , a], i) => lights.setMatrixAt(i, m.compose(new THREE.Vector3(x, y - 0.06, z), qn.setFromAxisAngle(up, -a), new THREE.Vector3(1, 1, 1))));
    lights.layers.enableAll();
    scene.add(lights);
  }
  bridgeSegs.length = 0;
  yield; for (const g of segs) bridgeSegs.push({ names: [...g.chain.names].join(" / "), kind: g.kind, up: !!g.chain.overStreet, merged: !!g.merged, a: [g.xs[0], g.ys[0], g.deck[0]], b: [g.xs[g.N - 1], g.ys[g.N - 1], g.deck[g.N - 1]], N: g.N, paths: g.out.map(o => Math.max(...o) - g.w / 2), open: g.wall ? g.wall.map(o => o.length - o.reduce((s, v) => s + v, 0)) : null });
  bridgeAudit.measured = nMeasured; bridgeAudit.extended = extended;
  labelBridges(features.bridges, decks, ox, oz);
  if (!parts.length) return;
  yield; findRiverPiers(parts);
  yield; const tracks = params.has("norails") ? null : trackGeometry(features.rails, ox, oz); if (tracks) parts.push(tracks);
  yield; const merged = mergeGeometries(parts);
  yield; for (const p of parts) p.dispose();
  mesh = new THREE.Mesh(merged, new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.02, side: THREE.DoubleSide }));
  mesh.material.emissiveNode = underLight();
  deckSurface(mesh.material);
  // Its shadow is looked up 1.6 of the shadow map's squares out from the surface (12 cm on foot, 25 on phones): both sides of a
  // deck cast, so within a square and its blur it shaded itself, in fine dark stripes (0.9 still showed them with the sun low).
  mesh.material.receivedShadowPositionNode = positionWorld.add(normalWorld.mul(uShadowTexel.mul(1.6).min(0.7)));
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  releaseLater(merged);   // phones: freed once uploaded (render/release.js)
}

// What the decks are made of, close to: the roadway takes the street's asphalt (the same photograph and warm grey, ground.js: plain
// vertex grey under a blue sky read as navy), the footpaths its concrete; both darken and shine when it is wet, the pale footpath most
// (water fills the pores that made it pale), as the ground does.
// Which is which goes by the vertex colour (TOP.road has a brightness of its own among the upward faces).
function deckSurface(m) {
  const c = vertexColor().rgb.toVar(), lum = c.dot(vec3(0.2126, 0.7152, 0.0722)).toVar(), up = smoothstep(0.7, 0.85, normalWorldGeometry.y.abs()).toVar();
  // Dry under a footbridge's canopy, or a deck passing overhead: whatever cover there is stands well above this surface.
  const open = quality === "low" ? float(1) : smoothstep(1, 3, surfaceAt(positionWorld).sub(depthAt(positionWorld.xz)).max(0).add(coverOver(positionWorld.xz)).sub(positionWorld.y)).oneMinus(), rained = uRainWet.mul(open).toVar();
  const road = smoothstep(0.075, 0.088, lum).mul(smoothstep(0.101, 0.106, lum).oneMinus()).mul(up).toVar(), wet = road.mul(rained);
  const damp = smoothstep(0.2, 0.3, lum).mul(smoothstep(0.7, 0.85, normalWorldGeometry.y)).mul(rained).toVar();   // (tops only, not a deck's underside)
  let col = c, rough = float(0.85);
  if (LOOK) {
    // (not the pale panels of a canopy seen from below: with the footpath's scuffs on them they looked like crumpled paper)
    const path = smoothstep(0.2, 0.3, lum).mul(up).mul(smoothstep(0.46, 0.5, lum).mul(step(cameraPosition.y, positionWorld.y)).oneMinus()), near = smoothstep(70, 140, distance(cameraPosition, positionWorld)).oneMinus();
    const photo = photoSurface({ uv: vec2(positionWorld.x, positionWorld.z.negate()), layer: select(road.greaterThan(0.5), float(LAYER.asphalt), float(LAYER.concrete)), k: uLook.mul(near).mul(max(road, path.mul(0.8))), ground: true, cracks: float(0) });
    col = mix(c, vec3(1.56, 1.45, 1.26).mul(lum), road.mul(uLook)).mul(mix(vec3(1), max(photo.tone, vec3(road.mul(0.8))), mix(float(0.55), float(1), road)));
    rough = mix(rough, photo.rough.max(0.55), photo.k.mul(0.7));
  }
  m.vertexColors = false;                  // (read above: with it on, the vertex colour is multiplied in a second time)
  // Where water lies in a film a few metres across, in the low places of a deck: a still, dark mirror of the sky.
  // (From the map one even sheen: the patches, each with an edge, read as a cow's hide, and the moon in them burnt white.)
  const q = positionWorld.xz, off0 = smoothstep(60, 200, distance(cameraPosition, positionWorld)).toVar();
  const film = quality === "low" ? float(0) : mix(smoothstep(0.02, 0.3, noise2(q.mul(0.42)).x.add(noise2(q.yx.mul(1.3)).y.mul(0.45))), float(0.25), off0).mul(wet.max(damp));
  // The concrete of walls, parapets and piers: a joint every 2.4 m, soft blotches, and streaks where rain runs down (darker while it
  // rains). Along the wall is x or z, whichever it runs with: the same all round a curve, where the face's own direction would jump.
  const n = normalWorldGeometry, y = positionWorld.y, wall = smoothstep(0.25, 0.45, n.y.abs()).oneMinus().mul(smoothstep(0.28, 0.34, lum)).toVar();
  const u = select(n.x.abs().greaterThan(n.z.abs()), positionWorld.z, positionWorld.x).toVar(), px = fwidth(u).max(0.002).toVar();
  const off = u.div(2.4).fract().sub(0.5).abs().sub(0.5).abs().mul(2.4), joint = smoothstep(px.mul(0.5).add(0.012), px.mul(1.5).add(0.02), off).oneMinus().mul(float(0.03).div(px.add(0.03)));
  let mark = joint.mul(0.42);
  if (quality !== "low") {
    const run = noise2(vec2(u.mul(2.3), y.mul(0.11))), blot = noise2(vec2(u.mul(0.31), y.mul(0.5)));
    mark = mark.add(smoothstep(0.05, 0.6, run.x.add(run.y.mul(0.5))).mul(rained.mul(0.22).add(0.13))).add(blot.x.mul(0.06)).add(rained.mul(0.1));
  }
  col = col.mul(mark.mul(wall).oneMinus());
  m.colorNode = col.mul(wet.mul(0.42).add(damp.mul(0.46)).oneMinus()).mul(film.mul(0.3).oneMinus());
  const sheen = mix(mix(mix(rough, float(0.32), wet), float(0.36), damp), float(0.07), film);
  m.roughnessNode = mix(sheen, sheen.max(0.64), uNight.mul(off0));
}

// The walking surfaces for walk mode (walkDeck, read by camera/decks.js), from the decks as drawn: a strip per 5 m step
// of each deck (edges at the footpaths' outer line, the footpaths a kerb's height up), a thin quad 0.25 m outside each
// edge that carries a parapet or rail (1 m tall, to the deck's underside), and every piece bucketed by 10 m.
function walkPieces(segs, ox, oz) {
  const P = walkDeck.pieces;
  for (const g of segs) {
    if (g.merged || !g.wall) continue;
    const { xs, ys, Y, N, hw, out, wall, kind } = g;
    const raw = [...(g.chain?.names || [])].map(n => BRIDGE_NAME[n] || n).filter(Boolean);
    const name = raw.find(n => /bridge|boardwalk|riverwalk|walk/i.test(n)) || raw[0] || "";
    const nrm = k => { const a = Math.max(0, k - 1), b = Math.min(N - 1, k + 1), dx = xs[b] - xs[a], dy = ys[b] - ys[a], m = Math.hypot(dx, dy) || 1; return [-dy / m, dx / m]; };
    const flat = g.board || g.stair, under = g.board ? 0.3 : THICK;
    for (let k = 0; k + 1 < N; k++) {
      const [n0x, n0z] = nrm(k), [n1x, n1z] = nrm(k + 1);
      const wl = g.hwS ? g.hwS[0] : hw, wr = g.hwS ? g.hwS[1] : hw;
      const pathL = !flat && (out[0][k] > wl[k] + 0.3 || out[0][k + 1] > wl[k + 1] + 0.3), pathR = !flat && (out[1][k] > wr[k] + 0.3 || out[1][k + 1] > wr[k + 1] + 0.3);
      const c0x = xs[k] - ox, c0z = ys[k] - oz, c1x = xs[k + 1] - ox, c1z = ys[k + 1] - oz;
      const hL = g.hwS ? g.hwS[0] : hw, hR = g.hwS ? g.hwS[1] : hw;
      P.push({ q: false, stand: kind !== "rail", c0x, c0z, c1x, c1z, n0x, n0z, n1x, n1z, hL0: hL[k], hL1: hL[k + 1], hR0: hR[k], hR1: hR[k + 1],
        oL0: out[0][k], oL1: out[0][k + 1], oR0: out[1][k], oR1: out[1][k + 1], y0: Y[k], y1: Y[k + 1],
        kL: pathL ? 0.15 : 0, kR: pathR ? 0.15 : 0, under, name, kind });
      for (const side of [0, 1]) {
        if (!g.stair && !(wall[side][k] && wall[side][k + 1])) continue;
        const sg = side ? -1 : 1, o0 = out[side][k], o1 = out[side][k + 1], top = (g.board ? 1.12 : 0.9) + (side ? (pathR ? 0.15 : 0) : (pathL ? 0.15 : 0));
        const e = (cx, cz, nx, nz, o) => [cx + nx * o * sg, cz + nz * o * sg];
        const [ax, az] = e(c0x, c0z, n0x, n0z, o0), [bx, bz] = e(c1x, c1z, n1x, n1z, o1);
        const [cx, cz] = e(c1x, c1z, n1x, n1z, o1 + 0.25), [dx, dz] = e(c0x, c0z, n0x, n0z, o0 + 0.25);
        P.push({ q: true, stand: false, x: [ax, bx, cx, dx], z: [az, bz, cz, dz], y: [Y[k] + top, Y[k + 1] + top, Y[k + 1] + top, Y[k] + top], under: top + under, name });
      }
    }
  }
  const grid = new Map();
  for (const o of P) {
    let x0, x1, z0, z1;
    if (o.q) { x0 = Math.min(...o.x); x1 = Math.max(...o.x); z0 = Math.min(...o.z); z1 = Math.max(...o.z); }
    else {
      const r = Math.max(o.oL0, o.oL1, o.oR0, o.oR1) + 0.5;
      x0 = Math.min(o.c0x, o.c1x) - r; x1 = Math.max(o.c0x, o.c1x) + r; z0 = Math.min(o.c0z, o.c1z) - r; z1 = Math.max(o.c0z, o.c1z) + r;
    }
    for (let i = Math.floor(x0 / 10); i <= Math.floor(x1 / 10); i++) for (let j = Math.floor(z0 / 10); j <= Math.floor(z1 / 10); j++) {
      const k = i * 65536 + j; let b = grid.get(k); if (!b) grid.set(k, b = []); b.push(o);
    }
  }
  walkDeck.grid = grid;
}

// Piers standing in the river, generic and hand-drawn alike, for the wakes the water draws behind them
// (water/river.js): whatever the bridge geometry puts more than 2 m below sea level over a river cell, gathered
// into clumps on a 2 m grid. [x, z, radius] in world metres.
export const riverPiers = [];
// The generic piers, for the walker to bump into (camera/solids.js): [x, z, deck direction (rad, atan2 of local dy,
// dx), length along the deck, width across], world metres. Hand-drawn bridges' own piers aren't listed.
export const landPiers = [];
function findRiverPiers(parts) {
  riverPiers.length = 0;
  const G = 2, cells = new Map(), ox = (S.NX - 1) / 2 * S.DX, oz = (S.NY - 1) / 2 * S.DX;
  for (const g of parts) {
    const p = g.getAttribute("position"); if (!p) continue;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k); if (y > -2 * W.vex) continue;
      const x = p.getX(k), z = p.getZ(k);
      const i = Math.floor((x + ox) / S.DX + 0.5), j = Math.floor((z + oz) / S.DX + 0.5);
      if (i < 0 || j < 0 || i >= S.NX || j >= S.NY || S.kind[j * S.NX + i] !== KIND.CHANNEL) continue;
      const key = `${Math.floor(x / G)},${Math.floor(z / G)}`;
      const c = cells.get(key) || cells.set(key, { n: 0, sx: 0, sz: 0, x0: x, x1: x, z0: z, z1: z }).get(key);
      c.n++; c.sx += x; c.sz += z; c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.z0 = Math.min(c.z0, z); c.z1 = Math.max(c.z1, z);
    }
  }
  const seen = new Set();
  for (const key of cells.keys()) {
    if (seen.has(key)) continue;
    const stack = [key], acc = { n: 0, sx: 0, sz: 0, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    seen.add(key);
    while (stack.length) {
      const k = stack.pop(), c = cells.get(k), [a, b] = k.split(",").map(Number);
      acc.n += c.n; acc.sx += c.sx; acc.sz += c.sz;
      acc.x0 = Math.min(acc.x0, c.x0); acc.x1 = Math.max(acc.x1, c.x1); acc.z0 = Math.min(acc.z0, c.z0); acc.z1 = Math.max(acc.z1, c.z1);
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
        const nk = `${a + da},${b + db}`;
        if (cells.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); }
      }
    }
    const r = Math.max(acc.x1 - acc.x0, acc.z1 - acc.z0) / 2;
    if (r < 30) riverPiers.push([(acc.x0 + acc.x1) / 2, (acc.z0 + acc.z1) / 2, Math.max(0.5, r)]);
  }
}

// Light under the decks. By day the underside and the piers face away from the sky and only the hemisphere light's
// warm ground colour reached them, so the space under a viaduct read as a brown-black hole; real ones are lit by
// the sunlit ground around them. So faces turned down or sideways get a neutral fill (less as the day fades). After
// dark they take the light of the night light map below them (the deck fittings' pools, street lamps nearby), as
// the ground does. Deck tops are left as they are.
function underLight() {
  const down = smoothstep(-0.2, 0.6, normalWorld.y).oneMinus(), c = vertexColor();
  const day = c.mul(vec3(0.5, 0.52, 0.55)).mul(down.mul(0.22)).mul(uNight.oneMinus());
  const nl = nightLightAt(positionWorld.xz);   // the lamps' channel holds the deck fittings too: LED white, not sodium amber
  const night = c.mul(vec3(0.92, 0.92, 0.88).mul(nl.lamp).add(vec3(1, 0.86, 0.68).mul(nl.shop))).mul(down.mul(0.45)).mul(uNight);
  return day.add(night);
}

// One label per named bridge, at the deck point nearest the middle of its longest way.
function labelBridges(ways, decks, ox, oz) {
  const best = new Map();
  for (const w of ways) {
    const name = BRIDGE_NAME[w.name] || (/bridge/i.test(w.name) && !/^ramp/i.test(w.name) ? w.name : null);
    if (!name) continue;
    const p = w.pts; let len = 0;
    for (let k = 2; k < p.length; k += 2) len += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
    if ((best.get(name)?.len || 0) < len) best.set(name, { len, x: (p[0] + p[p.length - 2]) / 2, y: (p[1] + p[p.length - 1]) / 2 });
  }
  for (const [name, m] of best) {
    let near = null, dmin = 40 * 40;
    for (const d of decks) for (let k = 0; k < d.xs.length; k++) {
      const e = (d.xs[k] - m.x) ** 2 + (d.ys[k] - m.y) ** 2;
      if (e < dmin) { dmin = e; near = [d.xs[k], d.ys[k], d.Y[k]]; }
    }
    if (near && Math.abs(near[0] - ox) < ox && Math.abs(near[1] - oz) < oz) bridgeLabels.push({ name, x: near[0] - ox, y: near[2] + 2, z: near[1] - oz });
  }
}

// Join bridge ways whose ends meet (within 1 m) into chains. A chain end that meets no other bridge way, or meets a
// road at ground level (`grade`: keys of their points), is free: it lands on the ground.
// Where three or more ways meet (a ramp leaving a carriageway at a gore), each way joins the one that runs on most
// nearly straight from it, the same road and width before others, and none that turns more than 60°: joining the
// first found had folded the Riverside Expressway back onto its own off-ramp at North Quay, drawn at the ramp's
// 8 m, with the low bank showing in the gap. A chain is drawn at the width of its longest way.
// A road deck cars drive is as wide as its lanes (features.json `k`, kerb to kerb), with shoulders and barriers on
// a motorway or trunk road: OSM maps each direction of a divided road on its own line, and the class width (16 m
// for a motorway) drew each one-way carriageway about twice its width, over the ramps beside it. Others keep the
// class width.
function deckWidth(b) {
  if (b.kind !== "road" || !b.k) return b.w;
  return Math.max(4, b.k + (b.c === "motorway" || b.c === "trunk" ? 2.4 : 0.6));
}

// A deck doesn't dive and come back. Where the survey read through a deck (under an overpass the Riverside
// Expressway's lowest returns by North Quay were the riverbank, 1.5 m, between readings of 8.6 and 7.9 m), a
// measured run under 30 m long standing more than 2 m below the line between the measured points either side of
// it (within 60 m) is dropped, and the deck is drawn across it.
function dropDips(mz, s) {
  const N = mz.length;
  for (let k = 0; k < N;) {
    if (mz[k] == null) { k++; continue; }
    // A run: measured points no more than 2.5 m apart in height from one to the next.
    let e = k; while (e + 1 < N && mz[e + 1] != null && Math.abs(mz[e + 1] - mz[e]) < 2.5) e++;
    if (s[e] - s[k] < 30) {
      let a = k - 1; while (a >= 0 && mz[a] == null) a--;
      let b = e + 1; while (b < N && mz[b] == null) b++;
      if (a >= 0 && b < N && s[k] - s[a] < 60 && s[b] - s[e] < 60) {
        let below = Infinity;
        for (let q = k; q <= e; q++) below = Math.min(below, mz[a] + (mz[b] - mz[a]) * (s[q] - s[a]) / (s[b] - s[a]) - mz[q]);
        if (below > 2) for (let q = k; q <= e; q++) mz[q] = null;
      }
    }
    k = e + 1;
  }
}

function chains(ways, grade = new Set()) {
  const key = (x, y) => `${Math.round(x)},${Math.round(y)}`;
  const ends = new Map(), add = (k, i, e) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push({ i, e }); };
  const info = ways.map((w, i) => {
    const p = w.pts, a = key(p[0], p[1]), b = key(p[p.length - 2], p[p.length - 1]);
    add(a, i, 0); add(b, i, 1); return { a, b };
  });
  const mids = new Map();
  ways.forEach((w, i) => { for (let k = 2; k < w.pts.length - 2; k += 2) { const m = key(w.pts[k], w.pts[k + 1]); if (!mids.has(m)) mids.set(m, []); mids.get(m).push(i); } });
  // The way's heading leaving its end e, over its first 8 m or so.
  const out0 = (i, e) => {
    const p = ways[i].pts, n = p.length / 2, at = q => e ? [p[2 * (n - 1 - q)], p[2 * (n - 1 - q) + 1]] : [p[2 * q], p[2 * q + 1]];
    const [x0, y0] = at(0); let q = 1, x = x0, y = y0;
    for (; q < n; q++) { [x, y] = at(q); if (Math.hypot(x - x0, y - y0) >= 8) break; }
    const l = Math.hypot(x - x0, y - y0) || 1; return [(x - x0) / l, (y - y0) / l];
  };
  const len = i => { const p = ways[i].pts; let l = 0; for (let k = 2; k < p.length; k += 2) l += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]); return l; };
  // pair[i * 2 + e]: the way end joined to way i's end e.
  const pair = new Map();
  for (const [k, list] of ends) {
    if (grade.has(k) || list.length < 2) continue;
    const cand = [];
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const A = list[a], B = list[b], wa = ways[A.i], wb = ways[B.i];
      if (A.i === B.i || wa.kind !== wb.kind) continue;
      const da = out0(A.i, A.e), db = out0(B.i, B.e), straight = -(da[0] * db[0] + da[1] * db[1]);
      if (straight < 0.5) continue;
      cand.push({ A, B, score: straight + (wa.name && wa.name === wb.name ? 0.15 : 0) + (Math.abs(wa.w - wb.w) < 0.5 ? 0.1 : 0) + (wa.layer === wb.layer ? 0.05 : 0) });
    }
    cand.sort((p, q) => q.score - p.score);
    for (const { A, B } of cand) {
      const ka = A.i * 2 + A.e, kb = B.i * 2 + B.e;
      if (pair.has(ka) || pair.has(kb)) continue;
      pair.set(ka, B); pair.set(kb, A);
    }
  }
  const used = new Uint8Array(ways.length), out = [];
  // The way end joined to way i's end e, if that way isn't in a chain yet.
  const nextAt = (i, e) => { const j = pair.get(i * 2 + e); return j && !used[j.i] ? j : undefined; };
  for (let i = 0; i < ways.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const zOf = j => ways[j].z || new Array(ways[j].pts.length / 2).fill(null);
    let pts = ways[i].pts.slice(), zs = zOf(i), head = info[i].a, tail = info[i].b;
    const names = new Set(ways[i].name ? [ways[i].name] : []);
    let w = ways[i].w, wl = len(i);
    const members = [i];
    const take = j => { used[j] = 1; members.push(j); if (ways[j].name) names.add(ways[j].name); const l = len(j); if (l > wl) { wl = l; w = ways[j].w; } };
    // Grow forward from the tail, then backward from the head; reverse ways as needed.
    for (let at = [i, 1], n; (n = nextAt(...at));) {
      const j = n.i, fwd = n.e === 0; take(j);
      const p = fwd ? ways[j].pts : reverse(ways[j].pts), zp = fwd ? zOf(j) : zOf(j).slice().reverse();
      pts = pts.concat(p.slice(2)); zs = zs.concat(zp.slice(1)); tail = fwd ? info[j].b : info[j].a; at = [j, fwd ? 1 : 0];
    }
    for (let at = [i, 0], n; (n = nextAt(...at));) {
      const j = n.i, fwd = n.e === 1; take(j);
      const p = fwd ? ways[j].pts : reverse(ways[j].pts), zp = fwd ? zOf(j) : zOf(j).slice().reverse();
      pts = p.slice(0, -2).concat(pts); zs = zp.slice(0, -1).concat(zs); head = fwd ? info[j].a : info[j].b; at = [j, fwd ? 0 : 1];
    }
    // An end on another deck's line (a vertex inside another way of its kind: the upper Wickham Terrace joins the Turbot
    // Street viaduct partway along) isn't free either: it stays at that deck's level.
    const free = k => ((ends.get(k) || []).length < 2 && !(mids.get(k) || []).some(j => ways[j].kind === ways[i].kind)) || grade.has(k);
    out.push({ pts, z: zs, kind: ways[i].kind, w, name: ways[i].name, names, members, free0: free(head), free1: free(tail) });
  }
  return out;
}
// A free end at the foot of a steep stretch of the street it joins carries on along that street over the steep
// stretch, so the deck meets the street at the street's own level. The street's ground there is a 5 m cell, or a
// slope drawn between cell centres, at the foot of a bank or a retaining wall: OSM ends the Riverside Expressway's
// ramps at William Street where the drawn ground is 4.5 m below the street they climb to, 6 m on, and the deck dived
// to it. Steep: the street's ground moves 15% or more over its first 3 m and keeps going until its next 3 m move
// under 12%, at least 1 m in all, within 20 m. Measured heights don't reach the added points (null). Returns
// [x, y, metres added, rise] at the old end, or null.
function extendEnd(chain, end, roads, gAt) {
  const p = chain.pts, n = p.length;
  const ex = end ? p[n - 2] : p[0], ey = end ? p[n - 1] : p[1], qx = end ? p[n - 4] : p[2], qy = end ? p[n - 3] : p[3];
  const L = Math.hypot(ex - qx, ey - qy) || 1, dx = (ex - qx) / L, dy = (ey - qy) / L;    // outward
  let best = null;
  for (const r of roads) for (let k = 0; k < r.p.length; k += 2) {
    if (Math.hypot(r.p[k] - ex, r.p[k + 1] - ey) > 1) continue;
    for (const dir of [2, -2]) {
      const j = k + dir; if (j < 0 || j >= r.p.length) continue;
      const ux = r.p[j] - r.p[k], uy = r.p[j + 1] - r.p[k + 1], dot = (ux * dx + uy * dy) / (Math.hypot(ux, uy) || 1);
      if (dot > 0.5 && (!best || dot > best.dot)) best = { rp: r.p, k, dir, dot };
    }
  }
  if (!best) return null;
  // The street from the end, resampled every metre up to 25 m.
  const { rp, k, dir } = best, line = [[ex, ey]];
  for (let i = k; line.length < 26;) {
    const j = i + dir; if (j < 0 || j >= rp.length) break;
    const [lx, ly] = line[line.length - 1], seg = Math.hypot(rp[j] - lx, rp[j + 1] - ly);
    if (seg < 1) { i = j; if (seg < 1e-6) continue; }
    else { line.push([lx + (rp[j] - lx) / seg, ly + (rp[j + 1] - ly) / seg]); continue; }
  }
  const g = line.map(([x, y]) => gAt(x, y));
  if (g.length < 5 || Math.abs(g[3] - g[0]) < 0.45) return null;
  let stop = -1;
  for (let t = 3; t + 3 < g.length && t <= 20; t++) if (Math.abs(g[t + 3] - g[t]) < 0.36) { stop = t; break; }
  if (stop < 0 || Math.abs(g[stop] - g[0]) < 1) return null;
  const add = []; for (let t = 1; t <= stop; t++) add.push(...line[t]);
  if (end) { chain.pts = p.concat(add); chain.z = chain.z.concat(new Array(stop).fill(null)); }
  else { const rev = []; for (let t = stop; t >= 1; t--) rev.push(...line[t]); chain.pts = rev.concat(p); chain.z = new Array(stop).fill(null).concat(chain.z); }
  return [Math.round(ex), Math.round(ey), stop, +(g[stop] - g[0]).toFixed(1), chain.kind, [...chain.names].join("/")];
}

// An end measured well above the ground drawn under it, where the bank it lands on starts a few metres further on: the railway and the busway at
// South Brisbane stand on banks 5 m high, and OSM ends their bridges at the kerb of the road below, so the decks came down onto that road. The deck
// goes on, straight, to where the ground is within 60 cm of it (16 m at most). One that runs into a building at its own level (the railway under the
// towers there) keeps that level: no longer a free end. Returns as extendEnd does, or null.
// Nor can one that would have to climb steeper than a ramp to clear the street under it: it has stairs at its ends, and stays up.
function staysUp(chain, over, gAt, flights) {
  if (!over) return; const p = chain.pts, n = p.length, clears = (h, far) => over.hits.every(([s, g]) => h + SLOPE * far(s) > g + 2.8 + THICK);
  if (chain.free0 && !clears(gAt(p[0], p[1]), s => s)) { chain.free0 = false; chain.overStreet = true; flights.push({ at: [p[0], p[1]], w: Math.min(3, chain.w) }); }
  if (chain.free1 && !clears(gAt(p[n - 2], p[n - 1]), s => over.len - s)) { chain.free1 = false; chain.overStreet = true; flights.push({ at: [p[n - 2], p[n - 1]], w: Math.min(3, chain.w) }); }
}
function landEnd(chain, end, gAt, inside, beside, crosses) {
  const p = chain.pts, z = chain.z, n = p.length, m = z.length; let k = end ? m - 1 : 0, far = 0;
  while (k > 0 && k < m - 1 && z[k] == null && far < 10) { const j = end ? k - 1 : k + 1; far += Math.hypot(p[2 * k] - p[2 * j], p[2 * k + 1] - p[2 * j + 1]); k = j; }
  if (z[k] == null) {
    // Never measured: a footbridge over a road that starts at a building's wall starts at its first floor, not at the pavement (QUT's Gardens Point:
    // they came down to 30 cm over the road between the blocks).
    if (chain.kind === "foot" && z.every(v => v == null) && crosses(chain)) { if (beside(end ? p[n - 2] : p[0], end ? p[n - 1] : p[1])) { chain[end ? "free1" : "free0"] = false; chain.overStreet = true; } }
    return null;
  }
  const ex = end ? p[n - 2] : p[0], ey = end ? p[n - 1] : p[1], qx = end ? p[n - 4] : p[2], qy = end ? p[n - 3] : p[3], L = Math.hypot(ex - qx, ey - qy) || 1, dx = (ex - qx) / L, dy = (ey - qy) / L, g0 = gAt(ex, ey);
  if (z[k] - 0.1 * far - g0 < 1) return null;
  for (let t = 1; t <= 16; t++) {
    const x = ex + dx * t, y = ey + dy * t, g = gAt(x, y); if (g < z[k] - 0.6 || g > z[k] + 1.5) continue;
    if (end) { chain.pts = p.concat(x, y); chain.z = z.concat(null); } else { chain.pts = [x, y].concat(p); chain.z = [null].concat(z); }
    return [Math.round(ex), Math.round(ey), t, +(g - g0).toFixed(1), chain.kind, [...chain.names].join("/")];
  }
  if (z[k] - g0 > 3 && [0, 3, 6].some(t => inside(ex + dx * t, ey + dy * t))) chain[end ? "free1" : "free0"] = false;
  return null;
}

const range = (a, b) => { const r = []; for (let k = a; a <= b ? k <= b : k >= b; k += a <= b ? 1 : -1) r.push(k); return r; };
function reverse(p) { const r = []; for (let k = p.length - 2; k >= 0; k -= 2) r.push(p[k], p[k + 1]); return r; }

// A deck along a centreline: the roadway (w wide), a footpath a kerb's height up where `out` (left, right: the deck's
// edge from the centre at each point) reaches past it, the slab's sides and underside, and a parapet on each edge
// unless `wall` opens it (another deck or a street meets it there).
function ribbon(xs, ys, Y, hw, kind, ox, oz, out, wall, hwS) {
  const N = xs.length, KERB = 0.15, PARA = 0.9;
  const pos = [], col = [], top = TOP[kind], path = TOP.foot;
  // Corners listed so a face looks outward (up, from a deck's top): the bounced light (look/bounce.js) is read 1.4 m out from
  // the side a face looks to, and wound the other way decks took their light, brown off the river, from underneath.
  const quad = (p0, p1, p2, p3, c) => { pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2); for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b); };
  const at = (k, d) => {                                       // the point d to the left of the centre at k
    const a = Math.max(0, k - 1), b = Math.min(N - 1, k + 1);
    let dx = xs[b] - xs[a], dy = ys[b] - ys[a]; const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
    return [xs[k] - dy * d - ox, ys[k] + dx * d - oz];
  };
  const P = ([x, z], y) => [x, y, z];
  for (let k = 0; k < N - 1; k++) {
    const y0 = Y[k], y1 = Y[k + 1], u0 = y0 - THICK, u1 = y1 - THICK;
    const oL0 = out[0][k], oL1 = out[0][k + 1], oR0 = out[1][k], oR1 = out[1][k + 1];
    const h0 = hwS ? hwS[0][k] : hw[k], h1 = hwS ? hwS[0][k + 1] : hw[k + 1], g0 = hwS ? hwS[1][k] : hw[k], g1 = hwS ? hwS[1][k + 1] : hw[k + 1];
    const rl0 = at(k, h0), rl1 = at(k + 1, h1), rr0 = at(k, -g0), rr1 = at(k + 1, -g1);
    const ol0 = at(k, oL0), ol1 = at(k + 1, oL1), or0 = at(k, -oR0), or1 = at(k + 1, -oR1);
    quad(P(rl0, y0), P(rr0, y0), P(rr1, y1), P(rl1, y1), top);
    // A railway deck carries its track: two dark rails 1.067 m apart (Queensland's narrow gauge) on the ballast.
    if (kind === "rail" && h0 > 1.2 && g0 > 1.2) for (const d of [0.57, -0.5]) {
      const a0 = at(k, d), b0 = at(k, d - 0.07), a1 = at(k + 1, d), b1 = at(k + 1, d - 0.07);
      quad(P(a0, y0 + 0.14), P(b0, y0 + 0.14), P(b1, y1 + 0.14), P(a1, y1 + 0.14), STEEL);
    }
    const pathL = oL0 > h0 + 0.3 || oL1 > h1 + 0.3, pathR = oR0 > g0 + 0.3 || oR1 > g1 + 0.3;
    const tL0 = y0 + (pathL ? KERB : 0), tL1 = y1 + (pathL ? KERB : 0), tR0 = y0 + (pathR ? KERB : 0), tR1 = y1 + (pathR ? KERB : 0);
    if (pathL) { quad(P(ol0, tL0), P(rl0, tL0), P(rl1, tL1), P(ol1, tL1), path); quad(P(rl0, y0), P(rl1, y1), P(rl1, tL1), P(rl0, tL0), SIDE); }
    if (pathR) { quad(P(rr0, tR0), P(or0, tR0), P(or1, tR1), P(rr1, tR1), path); quad(P(rr0, y0), P(rr0, tR0), P(rr1, tR1), P(rr1, y1), SIDE); }
    quad(P(ol0, u0), P(ol1, u1), P(or1, u1), P(or0, u0), UNDER);
    const wl = wall[0][k] && wall[0][k + 1] ? PARA : 0, wr = wall[1][k] && wall[1][k + 1] ? PARA : 0;
    quad(P(ol0, u0), P(ol0, tL0 + wl), P(ol1, tL1 + wl), P(ol1, u1), SIDE);
    quad(P(or0, u0), P(or1, u1), P(or1, tR1 + wr), P(or0, tR0 + wr), SIDE);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// A boardwalk along a polyline: hardwood decking 0.3 m thick (its bearers darker below), on pairs of round piles
// every 4 m under a headstock, from the drawn ground (the made-up bed, out over the river) up; and an open rail each
// side where bridges.js keeps a parapet: posts every 2 m, a top rail at 1.1 m and a mid rail. Pile spacing, sizes and
// colours are a guess, as for riverwalks of the kind.
function boardwalk(xs, ys, s, Y, out, wall, ox, oz, groundY) {
  const N = xs.length, D = 0.3, pos = [], col = [], parts = [];
  const quad = (p0, p1, p2, p3, c) => { pos.push(...p0, ...p2, ...p1, ...p0, ...p3, ...p2); for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b); };   // faces looking out, as ribbon's
  const dir = k => { const a = Math.max(0, k - 1), b = Math.min(N - 1, k + 1), dx = xs[b] - xs[a], dy = ys[b] - ys[a], m = Math.hypot(dx, dy) || 1; return [dx / m, dy / m]; };
  const at = (k, d, y) => { const [dx, dy] = dir(k); return [xs[k] - dy * d - ox, y, ys[k] + dx * d - oz]; };
  for (let k = 0; k < N - 1; k++) {
    const l0 = at(k, out[0][k], Y[k]), l1 = at(k + 1, out[0][k + 1], Y[k + 1]), r0 = at(k, -out[1][k], Y[k]), r1 = at(k + 1, -out[1][k + 1], Y[k + 1]);
    const dn = p => [p[0], p[1] - D, p[2]];
    quad(l0, r0, r1, l1, DECKING);
    quad(dn(l0), dn(l1), dn(r1), dn(r0), BEARER);
    quad(dn(l0), l0, l1, dn(l1), BEARER); quad(dn(r0), dn(r1), r1, r0, BEARER);
    // Rails: two flat bars along each side with a parapet.
    for (const [sd, w] of [[0, 1], [1, -1]]) {
      if (!(wall[sd][k] && wall[sd][k + 1])) continue;
      const a = at(k, w * (out[sd][k] - 0.05), Y[k]), b = at(k + 1, w * (out[sd][k + 1] - 0.05), Y[k + 1]);
      for (const [y0, y1] of [[1.02, 1.12], [0.5, 0.56]]) quad([a[0], a[1] + y0, a[2]], [b[0], b[1] + y0, b[2]], [b[0], b[1] + y1, b[2]], [a[0], a[1] + y1, a[2]], RAIL);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); parts.push(g);
  // Along the line by arc length: posts every 2 m, a bent of two piles every 4 m.
  const len = s[N - 1], put = v => {
    let k = 1; while (k < N - 1 && s[k] < v) k++;
    const t = (v - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1]), lerp = (a, b) => a + (b - a) * t;
    const [dx, dy] = dir(k), x = lerp(xs[k - 1], xs[k]), y = lerp(ys[k - 1], ys[k]);
    return { k, x, y, dx, dy, Y: lerp(Y[k - 1], Y[k]), oL: lerp(out[0][k - 1], out[0][k]), oR: lerp(out[1][k - 1], out[1][k]) };
  };
  const box = (p, w, d, h, y, c) => {                         // an upright box at a plan point, turned with the line
    const b = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    b.rotateY(-Math.atan2(p.dy, p.dx)); b.translate(p.px, y + h / 2, p.pz); b.deleteAttribute("uv");
    const c3 = new Float32Array(b.attributes.position.count * 3); for (let i = 0; i < c3.length; i += 3) { c3[i] = c.r; c3[i + 1] = c.g; c3[i + 2] = c.b; }
    b.setAttribute("color", new THREE.BufferAttribute(c3, 3)); return b;
  };
  const off = (p, d) => ({ ...p, px: p.x - p.dy * d - ox, pz: p.y + p.dx * d - oz });
  for (let v = 1; v < len - 0.5; v += 2) {
    const p = put(v);
    for (const [sd, w] of [[0, 1], [1, -1]]) {
      if (!(wall[sd][p.k - 1] && wall[sd][p.k])) continue;
      parts.push(box(off(p, w * ((sd ? p.oR : p.oL) - 0.05)), 0.08, 0.08, 1.12, p.Y, RAIL));
    }
    if ((v - 1) % 4) continue;
    const top = p.Y - D, bot = groundY(p.x, p.y) - 0.3;
    if (top - bot < 0.4) continue;
    parts.push(box(off(p, (p.oL - p.oR) / 2), 0.3, p.oL + p.oR - 0.2, 0.25, top - 0.25, BEARER));
    for (const d of [p.oL - 0.35, -(p.oR - 0.35)]) {
      const c = off(p, d), pile = new THREE.CylinderGeometry(0.17, 0.17, top - bot, 6, 1, true).toNonIndexed();
      pile.translate(c.px, (top + bot) / 2, c.pz); paint(pile, () => PILE); pile.deleteAttribute("uv"); parts.push(pile);
    }
  }
  return parts;
}

// A flight of stairs along a polyline from Y[0] to Y[N−1]: steps of at most 0.17 m, each a block reaching under the
// one before, between two sloping side walls with a rail-height top.
function stairs(xs, ys, s, Y, w, ox, oz) {
  const out = [], len = s.at(-1), n = Math.max(2, Math.ceil(Math.abs(Y.at(-1) - Y[0]) / 0.17)), rise = (Y.at(-1) - Y[0]) / n;
  const at = v => {                                          // position and direction at arc length v
    let k = 1; while (k < xs.length - 1 && s[k] < v) k++;
    const t = (v - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1]), dx = xs[k] - xs[k - 1], dy = ys[k] - ys[k - 1], m = Math.hypot(dx, dy) || 1;
    return [xs[k - 1] + dx * t, ys[k - 1] + dy * t, dx / m, dy / m];
  };
  for (let i = 0; i < n; i++) {
    const [x, y, dx, dy] = at((i + 0.5) * len / n), top = Y[0] + rise * (i + 1), h = Math.abs(rise) + 0.3;
    const b = new THREE.BoxGeometry(len / n + 0.03, h, w).toNonIndexed();
    b.rotateY(-Math.atan2(dy, dx)); b.translate(x - ox, top - h / 2, y - oz);
    paint(b, v => b.attributes.normal.getY(v) > 0.5 ? TOP.foot : SIDE); b.deleteAttribute("uv"); out.push(b);
  }
  // Side walls: from 0.6 m under the steps to 0.9 m over them, the full length.
  const pos = [], col = [];
  for (const sd of [1, -1]) for (let k = 0; k < xs.length - 1; k++) {
    const p = q => { const a = Math.max(0, q - 1), b = Math.min(xs.length - 1, q + 1), dx = xs[b] - xs[a], dy = ys[b] - ys[a], m = Math.hypot(dx, dy) || 1;
      return [xs[q] - dy / m * (w / 2 + 0.15) * sd - ox, ys[q] + dx / m * (w / 2 + 0.15) * sd - oz]; };
    const [ax, az] = p(k), [bx, bz] = p(k + 1), ya = Y[0] + (Y.at(-1) - Y[0]) * s[k] / len, yb = Y[0] + (Y.at(-1) - Y[0]) * s[k + 1] / len;
    pos.push(ax, ya - 0.6, az, bx, yb - 0.6, bz, bx, yb + 0.9, bz, ax, ya - 0.6, az, bx, yb + 0.9, bz, ax, ya + 0.9, az);
    for (let i = 0; i < 6; i++) col.push(SIDE.r, SIDE.g, SIDE.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); out.push(g);
  return out;
}

// Markings on a road deck, as on the street it carries (streets.js): lane lines in 3 m dashes with 6 m gaps, a
// double centre line on a two-way road, and a yellow line 0.3 m in from each edge (no stopping on a viaduct). Lanes
// come from the at-grade road that meets an end of the deck (features.json roads), else one per 3.3 m.
const PAINT = new THREE.Color("#dedbd2"), YELLOW = new THREE.Color("#e0b52c");
function deckMarks(xs, ys, s, Y, hws, roads, ox, oz, hx, hz, skip, gore) {
  const w = 2 * Math.max(...hws);
  const N = xs.length, len = s[N - 1]; if (len < 6) return null;
  const dir = k => { const a = Math.max(0, k - 1), b = Math.min(N - 1, k + 1), dx = xs[b] - xs[a], dy = ys[b] - ys[a], m = Math.hypot(dx, dy) || 1; return [dx / m, dy / m]; };
  let best = null, bd = 6;
  for (const r of roads) for (const [e, q] of [[0, 0], [N - 1, 0], [0, r.p.length - 2], [N - 1, r.p.length - 2]]) {
    const d = Math.hypot(r.p[q] - xs[e], r.p[q + 1] - ys[e]);
    if (d < bd) {
      bd = d;
      const q2 = q ? q - 2 : 2, rx = (r.p[q] - r.p[q2]) * (q ? 1 : -1), ry = (r.p[q + 1] - r.p[q2 + 1]) * (q ? 1 : -1), [dx, dy] = dir(e);
      best = { r, flip: (rx * dx + ry * dy) * (e ? 1 : -1) * (q ? 1 : -1) < 0 };
    }
  }
  const l = best ? best.r.l : Math.max(1, Math.round((w - 0.8) / 3.3)), o = best ? best.r.o : 0;
  const wc = Math.min(w - 0.8, best?.r.t ?? w - 0.8), lw = wc / l;
  let f = o ? l : best?.r.f ?? l / 2; if (best?.flip && !o) f = l - f;
  const pt = v => {                                            // point, height and direction at arc length v
    let k = 1; while (k < N - 1 && s[k] < v) k++;
    const u = (v - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1]), [dx, dy] = dir(k);
    return [xs[k - 1] + (xs[k] - xs[k - 1]) * u, ys[k - 1] + (ys[k] - ys[k - 1]) * u, Y[k - 1] + (Y[k] - Y[k - 1]) * u + 0.03, dx, dy,
      hws[k - 1] + (hws[k] - hws[k - 1]) * u];
  };
  const pos = [], col = [];
  // Along the deck from arc a to b, centred `off(h)` to the left, h the half width there (a number: a fixed offset).
  const strip = (a, b, offF, wid, c, when) => {
    for (let v = a; v < b - 0.01; v += 1) {
      if (when && !when(v + 0.5)) continue;
      const e = Math.min(b, v + 1), [x0, y0, z0, dx0, dy0, hA] = pt(v), [x1, y1, z1, dx1, dy1, hB] = pt(e);
      const oA = typeof offF === "function" ? offF(hA) : offF, oB = typeof offF === "function" ? offF(hB) : offF, off = (oA + oB) / 2;
      if (Math.abs(x0 - ox) > hx || Math.abs(y0 - oz) > hz) continue;
      const mo = (x0 + x1) / 2 - (dy0 + dy1) / 2 * off, mz = (y0 + y1) / 2 + (dx0 + dx1) / 2 * off;
      if (skip(mo, mz)) continue;
      const P = (x, y, dx, dy, d, z) => [x - dy * d - ox, z, y + dx * d - oz];
      const q = [P(x0, y0, dx0, dy0, oA + wid / 2, z0), P(x0, y0, dx0, dy0, oA - wid / 2, z0), P(x1, y1, dx1, dy1, oB - wid / 2, z1), P(x1, y1, dx1, dy1, oB + wid / 2, z1)];
      pos.push(...q[0], ...q[2], ...q[1], ...q[0], ...q[3], ...q[2]);          // facing up, as the deck under it
      for (let i = 0; i < 6; i++) col.push(c.r, c.g, c.b);
    }
  };
  // Lane lines keep their share of the carriageway as the deck tapers to the street it meets.
  // Edge lines: yellow (no stopping on a viaduct), white beside a gore or verge (a lane's edge at a merge).
  const kAt = v => { let k = 0; while (k < N - 1 && s[k + 1] < v) k++; return v - s[k] < s[Math.min(N - 1, k + 1)] - v ? k : Math.min(N - 1, k + 1); };
  for (const [sd, side] of [[1, 0], [-1, 1]]) {
    const g = v => !!gore?.[side][kAt(v)];
    strip(0, len, h => sd * (h - 0.3), 0.12, YELLOW, v => !g(v));
    strip(0, len, h => sd * (h - 0.3), 0.15, PAINT, g);
  }
  for (let k = 1; k < l; k++) {
    const off = h => (-wc / 2 + k * lw) * Math.min(1, (2 * h - 0.8) / wc);
    if (!o && k === f) { for (const d of [-0.18, 0.18]) strip(0, len, h => off(h) + d, 0.15, PAINT); continue; }
    for (let v = 1.5; v + 3 <= len - 1; v += 9) strip(v, v + 3, off, 0.15, PAINT);
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// Retaining walls in the junctions laid by hand (junctions.js): where two neighbouring open cells inside a junction's
// box differ by more than 2.5 m, a block from the upper cell's centre to the lower one's, flush with the upper
// ground, with a parapet along its face. The ground mesh slopes straight from cell centre to cell centre, so the
// block hides that slope and leaves a sheer face at the lower cell's centre.
const CAP = new THREE.Color("#b8b2a6");
function junctionWalls(ox, oz, underDeck, pieces) {
  const out = [], { NX, NY, DX } = S, open = c => S.kind[c] !== KIND.BUILDING && S.kind[c] !== KIND.CHANNEL;
  const faces = [];
  for (const { box: [x0, y0, x1, y1] } of JUNCTIONS) {
    for (let j = Math.floor(y0 / DX); j <= Math.floor(y1 / DX); j++) for (let i = Math.floor(x0 / DX); i <= Math.floor(x1 / DX); i++) {
      const c = j * NX + i; if (i < 0 || j < 0 || i >= NX - 1 || j >= NY - 1 || !open(c)) continue;
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const e = c + di + dj * NX; if (!open(e)) continue;
        const a = groundCell(c), b = groundCell(e); if (Math.abs(a - b) <= 2.5) continue;
        if (underDeck((i + 0.5 + di / 2) * DX, (j + 0.5 + dj / 2) * DX, Math.max(a, b))) continue;
        if (ledges.mouths.some(m => { const x = (i + 0.5 + di / 2) * DX - m.x, y = (j + 0.5 + dj / 2) * DX - m.y, u = x * m.d[0] + y * m.d[1]; return u > -6 && u < 28 && Math.abs(y * m.d[0] - x * m.d[1]) < m.e + 4; })) continue;      // (a tunnel's front holds that hill up)
        faces.push({ i, j, di, dj, a, b });
      }
    }
  }
  // A wall stands only as part of a run of three blocks or more (15 m): a lone 5 m stub where the cells happen to
  // step reads as clutter, not as a wall. Blocks join when their footprints touch.
  const root = faces.map((_, k) => k), find = k => root[k] === k ? k : (root[k] = find(root[k]));
  const rect = f => [f.i * DX, f.j * DX, (f.i + 1 + f.di) * DX, (f.j + 1 + f.dj) * DX];
  for (let p = 0; p < faces.length; p++) for (let q = p + 1; q < faces.length; q++) {
    const A = rect(faces[p]), B = rect(faces[q]);
    if (A[0] < B[2] - DX / 2 + 0.01 && B[0] < A[2] - DX / 2 + 0.01 && A[1] < B[3] - DX / 2 + 0.01 && B[1] < A[3] - DX / 2 + 0.01) root[find(p)] = find(q);
  }
  const size = new Map(); faces.forEach((_, k) => size.set(find(k), (size.get(find(k)) || 0) + 1));
  for (const [k, { i, j, di, dj, a, b }] of faces.entries()) {
    if (size.get(find(k)) < 3) continue;
    const hi = Math.max(a, b) * W.vex, lo = Math.min(a, b) * W.vex - 0.3, up = a > b ? 0 : 1;   // up: which cell is higher
    // Cell centres in world space; the block spans them along (di, dj) and one cell across.
    const cx = (i + 0.5) * DX - ox, cz = (j + 0.5) * DX - oz;
    const blk = new THREE.BoxGeometry(DX, hi - lo, DX).toNonIndexed();
    blk.translate(cx + di * DX / 2, (hi + lo) / 2, cz + dj * DX / 2);
    paint(blk, v => blk.attributes.normal.getY(v) > 0.5 ? CAP : SIDE);
    blk.deleteAttribute("uv"); out.push(blk);
    // For walk mode: the top, solid to the lower ground (camera/decks.js), and the parapet along the face.
    const bx0 = cx - DX / 2, bz0 = cz - DX / 2, bx1 = cx + DX / 2 + di * DX, bz1 = cz + DX / 2 + dj * DX;
    pieces.push({ q: true, stand: true, x: [bx0, bx1, bx1, bx0], z: [bz0, bz0, bz1, bz1], y: [hi, hi, hi, hi], under: hi - lo, name: "" });
    // Parapet along the face (the lower cell's centre).
    const fx = up ? cx : cx + di * DX, fz = up ? cz : cz + dj * DX, inward = up ? 1 : -1;
    const par = new THREE.BoxGeometry(di ? 0.3 : DX, 0.9, di ? DX : 0.3).toNonIndexed();
    par.translate(fx + di * 0.15 * inward, hi + 0.45, fz + dj * 0.15 * inward);
    paint(par, () => SIDE); par.deleteAttribute("uv"); out.push(par);
    const px0 = fx + di * 0.15 * inward - (di ? 0.15 : DX / 2), px1 = fx + di * 0.15 * inward + (di ? 0.15 : DX / 2);
    const pz0 = fz + dj * 0.15 * inward - (di ? DX / 2 : 0.15), pz1 = fz + dj * 0.15 * inward + (di ? DX / 2 : 0.15);
    pieces.push({ q: true, stand: false, x: [px0, px1, px1, px0], z: [pz0, pz0, pz1, pz1], y: [hi + 0.9, hi + 0.9, hi + 0.9, hi + 0.9], under: 0.9 + hi - lo, name: "" });
  }
  return out;
}

// Whether (x, y) lies inside a four-cornered polygon (even-odd rule).
function inQuad(x, y, q) {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const [xi, yi] = q[i], [xj, yj] = q[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function paint(g, f) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) { const c = f(v); a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
}
