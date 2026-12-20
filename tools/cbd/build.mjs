// Build the shipped CBD tile from data-raw/cbd/ (see fetch.mjs) into public/data/cbd/. Run: npm run cbd:build
//   grid.bin        per 5 m cell, row 0 at the north edge: ground (Int16, cm AHD), kind (Uint8), flood bits
//                   (Uint8: 1 = Feb 2022, 2 = Jan 2011, 4 = Jan 1974 Council extent covers the cell centre)
//   buildings.json  footprints in local metres (x east from the west edge, y south from the north edge) with
//                   height, base (m AHD), height source and name
//   features.json   bridges (decks that water passes under) and mapped trees
//   drains.json     Council's stormwater network: nodes and pipes with invert levels, outlets, valves (drains.mjs)
//   gauge.json      river level records at the City for 2022, 2011 and 1974, m AHD (gauge.mjs)
//   meta.json       area, grid, layout of grid.bin, river centreline with AMTD, sources and licences
// Also writes data-raw/cbd/preview.png, a plan view for checking the result by eye.
import fs from "fs";
import { AREA, NX, NY, toLocal } from "./area.mjs";
import { readOsm, areas, wayCoords } from "./osm.mjs";
import { fillRings, strokeLine, clipRing, pointInRings, ringArea } from "./raster.mjs";
import { png } from "./png.mjs";
import { buildGauge, writeSlope } from "./gauge.mjs";
import { buildDrains, NODE } from "./drains.mjs";
import { carriageway, underBridge } from "./roads.mjs";
import { fillLevel } from "../../src/world/junctions.js";
import { shopPois, assignShopNames, SHOPLIKE } from "./shopnames.mjs";

// CBD_OUT (with CBD_DX in area.mjs) writes a trial tile elsewhere, e.g. data-raw/cbd/2m/ for 2 m cells.
const RAW = new URL("../../data-raw/cbd/", import.meta.url);
const OUT = process.env.CBD_OUT ? new URL(`../../${process.env.CBD_OUT.replace(/\/?$/, "/")}`, import.meta.url) : new URL("../../public/data/cbd/", import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
const KIND = { GROUND: 0, CHANNEL: 1, ROAD: 2, BUILDING: 5, PARK: 6 };
const W1 = AREA.W, H1 = AREA.H, R = AREA.DX;           // 1 m raster size, and 1 m pixels per model cell side
const log = (...a) => console.log(...a);

// ---- OpenStreetMap ----
const osm = readOsm(new URL("osm.xml", RAW));
log(`osm: ${osm.nodes.size} nodes, ${osm.ways.size} ways, ${osm.rels.length} relations`);
const local = ring => { const out = []; for (const [lon, lat] of ring) out.push(...toLocal(lon, lat)); if (out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2; return out; };
const r1 = v => Math.round(v * 10) / 10;
// Typical widths of a road by class, m (road strokes below, and bridge decks).
const WIDTH = { motorway: 16, trunk: 14, primary: 13, secondary: 11, tertiary: 10, unclassified: 8, residential: 8,
  living_street: 7, service: 5, pedestrian: 7, footway: 3, cycleway: 3, path: 2.5, motorway_link: 8, trunk_link: 8,
  primary_link: 7, secondary_link: 7, tertiary_link: 7 };
const isBridgeWay = t => t.bridge && t.bridge !== "no" && (t.highway || t.railway === "rail" || t.railway === "light_rail");
const bridgeWidth = t => t.railway ? 9 : WIDTH[t.highway] ?? 6;

// ---- Ground: Brisbane 2019 LiDAR DEM at 1 m; construction pits dug by 2019 filled from the 2014 survey ----
function readDem(year) {
  const z = new Float32Array(W1 * H1).fill(NaN), n = W1 * (H1 / 2);
  ["north", "south"].forEach((k, o) => {
    const b = fs.readFileSync(new URL(`dem${year}-${k}.bsq`, RAW));
    if (b.length < n * 4 + n / 8) throw new Error(`dem${year}-${k}.bsq is short: rerun fetch.mjs`);
    const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + n * 4)), m = b.subarray(n * 4);
    for (let i = 0; i < n; i++) if ((m[i >> 3] >> (7 - (i & 7))) & 1) z[o * n + i] = f[i];
  });
  return z;
}
const z19 = readDem(2019), z14 = readDem(2014);
let patched = 0;
for (let p = 0; p < z19.length; p++) if (z19[p] < z14[p] - 2) { z19[p] = z14[p]; patched++; }
log(`ground: ${(patched / 1e4).toFixed(2)} ha of 2019 construction pits filled from 2014`);
// Decks the 2019 survey kept as ground. Its classification left some bridge decks in the ground class, so the
// bare-earth DEM carries them: behind Central Station the Turbot Street viaduct stood as a 28 m plateau with a
// 15 m wall down to the railway beneath it, and the Riverside Expressway and the Story Bridge's approaches did
// the same. Within 2 m of a bridge way's deck (OSM), 2019 ground more than 2 m above 2014's is the deck, so 2014
// is used there, where 2014's ground stands at 8 m AHD or more: above any river or flood here (the highest held
// river is about 6 m), so the flood model is unchanged. Lower down (the Riverside Expressway along the bank, the
// Story Bridge's approaches) the deck stays in the ground for now: lowering it there changes the river's edge,
// and every recording would have to be made again. The drains keep the ground as it was (`unDecked`): their pits'
// levels are in the recordings, and none of them stands within 2 m of any flood.
// CBD_DECK_MIN (m AHD, default 8) moves that limit, and CBD_DECK_DRAINS=1 builds the drains on the patched ground,
// for a trial tile (CBD_OUT).
const DECK_MIN = process.env.CBD_DECK_MIN != null ? +process.env.CBD_DECK_MIN : 8;
let decked = 0;
const unDecked = new Map();   // 1 m square → its 2019 height before the patch
{
  const near = new Uint8Array(W1 * H1);
  for (const w of osm.ways.values()) {
    if (!isBridgeWay(w.tags)) continue;
    const c = wayCoords(osm, w);
    if (c) strokeLine(local(c), bridgeWidth(w.tags) / 2 + 2, W1, H1, 1, (x, y) => { near[y * W1 + x] = 1; });
  }
  for (let p = 0; p < z19.length; p++) if (near[p] && z19[p] > z14[p] + 2 && z14[p] >= DECK_MIN) { unDecked.set(p, z19[p]); z19[p] = z14[p]; decked++; }
}
log(`ground: ${(decked / 1e4).toFixed(2)} ha of bridge deck taken for ground in 2019 lowered to 2014`);
// Roads under a deck. Behind Central Station, Creek Street and the Wickham Terrace underpass run under the Turbot
// Street viaduct (OSM covered=yes), between bridges of their own over the rail cutting. The patch above dropped
// their stretch under the viaduct to 2014's ground, the cutting's floor, so each road sank into a pit between its
// two ends. So along every road or path that isn't a bridge or a tunnel, the patched squares within its half width
// + 2 m take the road's own profile: straight between the nearest heights along it that weren't patched, or, at an
// end joined to a bridge, that bridge's deck height near the end where no higher bridge stands over it (from the
// point cloud's deck class, or the 2019 ground where the survey kept the deck as ground). Above 8 m AHD like the patch, so the flood model is unchanged.
let underDeck = 0;
{
  const ends = new Map();       // node → bridges ending there
  const bridgeWays = [];
  for (const w of osm.ways.values()) if (isBridgeWay(w.tags)) {
    const c = wayCoords(osm, w); if (!c) continue;
    const b = { pts: local(c), layer: +w.tags.layer || 1, hw: bridgeWidth(w.tags) / 2, first: w.nds[0], last: w.nds.at(-1) };
    bridgeWays.push(b);
    for (const id of [w.nds[0], w.nds.at(-1)]) { if (!ends.has(id)) ends.set(id, []); ends.get(id).push(b); }
  }
  const segDist = (pts, x, y) => {
    let d = Infinity;
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k], ay = pts[k + 1], dx = pts[k + 2] - ax, dy = pts[k + 3] - ay, L2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
      d = Math.min(d, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    return d;
  };
  // The bridge deck as the 2019 point cloud saw it (class 17, the lowest return per 1 m square), cached by
  // `npm run cbd:decks` (decks.mjs). Where it's there, a bridge's height comes from it or from a deck the survey kept
  // as ground, never from 2019 ground under the deck: the Wickham Terrace bridge's ground is the rail cutting, 6 m
  // below its deck. Without it (first build), from the 2019 ground as before.
  const deckLow = (() => {
    const u = new URL("decks-low-1m.bin", RAW); if (!fs.existsSync(u)) return null;
    const b = fs.readFileSync(u); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + W1 * H1 * 4));
  })();
  const deckAt = pix => {
    if (!deckLow) return unDecked.get(pix) ?? z19[pix];
    const d = deckLow[pix]; return d === d ? d : unDecked.get(pix) ?? NaN;
  };
  const covered = (b, x, y) => bridgeWays.some(o => o !== b && o.layer > b.layer && segDist(o.pts, x, y) < o.hw + 1.5);
  // A bridge's own 2019 height near its end at node `id`: walk in from that end, 1 m at a time, up to 40 m, and take
  // the first 15 m clear of a higher deck; a short
  // piece wholly under a higher deck hands on to the bridges at its other end.
  const bridgeEnd = (b, id, depth = 0) => {
    const p = b.pts, fwd = id === b.first, n = p.length / 2;
    let prev = null, walked = 0, from = -1;
    const vals = [];
    for (let q = 0; q < n && walked <= 40; q++) {
      const k = fwd ? q : n - 1 - q, x = p[2 * k], y = p[2 * k + 1];
      if (prev) {
        const L = Math.hypot(x - prev[0], y - prev[1]);
        for (let s = 0; s < L && walked <= 40; s += 1, walked += 1) {
          const sx = prev[0] + (x - prev[0]) * s / L, sy = prev[1] + (y - prev[1]) * s / L;
          if (covered(b, sx, sy) || (from >= 0 && walked > from + 15)) continue;
          const pix = Math.floor(sy) * W1 + Math.floor(sx), v = deckAt(pix);
          if (v === v) { if (from < 0) from = walked; vals.push(v); }
        }
      }
      prev = [x, y];
    }
    // The lower quarter of the first 15 m clear of higher decks: the edge of the deck over it reads high.
    if (vals.length) return vals.sort((u, v) => u - v)[Math.floor(vals.length / 4)];
    if (depth >= 3) return null;
    const other = id === b.first ? b.last : b.first;
    const hs = (ends.get(other) || []).filter(o => o !== b).map(o => bridgeEnd(o, other, depth + 1)).filter(v => v != null);
    return hs.length ? Math.min(...hs) : null;
  };
  for (const w of osm.ways.values()) {
    const t = w.tags;
    if (!t.highway || isBridgeWay(t) || (t.tunnel && t.tunnel !== "no" && t.tunnel !== "building_passage") || t.area === "yes") continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const p = local(c), hw = (WIDTH[t.highway] ?? 4) / 2 + 2;
    // The way at 1 m steps: position, distance along, and the height there if it wasn't patched.
    const xs = [], ys = [], zs = [];
    let hit = false;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const L = Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]), m = Math.max(1, Math.ceil(L));
      for (let q = k ? 1 : 0; q <= m; q++) {
        const x = p[k] + (p[k + 2] - p[k]) * q / m, y = p[k + 1] + (p[k + 3] - p[k + 1]) * q / m;
        const pix = Math.floor(y) * W1 + Math.floor(x), out = x < 0 || y < 0 || x >= W1 || y >= H1;
        xs.push(x); ys.push(y);
        if (!out && unDecked.has(pix)) { hit = true; zs.push(null); } else zs.push(out ? null : z19[pix]);
      }
    }
    if (!hit) continue;
    // Ends inside the patch that join a bridge take the bridge's height there.
    for (const [id, at] of [[w.nds[0], 0], [w.nds.at(-1), zs.length - 1]]) {
      if (zs[at] != null) continue;
      const hs = (ends.get(id) || []).map(b => bridgeEnd(b, id)).filter(v => v != null);
      if (hs.length) zs[at] = Math.min(...hs);
    }
    // Fill the gaps straight between known heights (or level with the only one).
    const known = zs.map((v, k) => v == null || v !== v ? -1 : k).filter(k => k >= 0);
    if (!known.length) continue;
    const prof = zs.map((v, k) => {
      if (v != null && v === v) return v;
      let a = -1, b = -1;
      for (const q of known) { if (q < k) a = q; else { b = q; break; } }
      if (a < 0) return zs[b]; if (b < 0) return zs[a];
      return zs[a] + (zs[b] - zs[a]) * (k - a) / (b - a);
    });
    // Each patched square near the way takes the profile at its nearest step.
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - hw)), x1 = Math.min(W1 - 1, Math.ceil(Math.max(...xs) + hw));
    const y0 = Math.max(0, Math.floor(Math.min(...ys) - hw)), y1 = Math.min(H1 - 1, Math.ceil(Math.max(...ys) + hw));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const pix = y * W1 + x; if (!unDecked.has(pix)) continue;
      let best = -1, bd = hw * hw;
      for (let k = 0; k < xs.length; k++) { const d = (xs[k] - x - 0.5) ** 2 + (ys[k] - y - 0.5) ** 2; if (d <= bd) { bd = d; best = k; } }
      if (best >= 0 && prof[best] > z19[pix]) { z19[pix] = prof[best]; underDeck++; }
    }
  }
}
log(`ground: ${(underDeck / 1e4).toFixed(2)} ha of roads under a deck set to their own profile`);

// ---- River: the LiDAR has no ground under water. Cells at least half void and joined to the tile edge in a
// large body are river; small voids (ponds) are filled with the surrounding ground. ----
const N = NX * NY, ground = new Float32Array(N), voidFrac = new Float32Array(N);
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
  let s = 0, n = 0, v = 0;
  for (let y = j * R; y < (j + 1) * R; y++) for (let x = i * R; x < (i + 1) * R; x++) {
    const e = z19[y * W1 + x];
    if (Number.isNaN(e)) v++; else { s += e; n++; }
  }
  ground[j * NX + i] = n ? s / n : NaN;
  voidFrac[j * NX + i] = v / (R * R);
}
const kind = new Uint8Array(N), comp = new Int32Array(N).fill(-1);
let ponds = 0;
for (let c0 = 0; c0 < N; c0++) {
  if (voidFrac[c0] < 0.5 || comp[c0] >= 0) continue;
  const stack = [c0], cells = [];
  let edge = false;
  comp[c0] = c0;
  while (stack.length) {
    const c = stack.pop(), i = c % NX, j = (c / NX) | 0;
    cells.push(c);
    if (i === 0 || j === 0 || i === NX - 1 || j === NY - 1) edge = true;
    for (const d of [i > 0 ? -1 : 0, i < NX - 1 ? 1 : 0, j > 0 ? -NX : 0, j < NY - 1 ? NX : 0]) {
      const e = c + d;
      if (d && comp[e] < 0 && voidFrac[e] >= 0.5) { comp[e] = c0; stack.push(e); }
    }
  }
  if (edge && cells.length * R * R > 50000) for (const c of cells) kind[c] = KIND.CHANNEL;   // 5 ha (2,000 cells at 5 m)
  else ponds++;
}
// Fill remaining voids (ponds, and the void part of bank cells) from neighbours, outward in rings.
for (let pass = 0, left = 1; left && pass < 400; pass++) {
  left = 0;
  const next = Float32Array.from(ground);
  for (let c = 0; c < N; c++) {
    if (!Number.isNaN(ground[c]) || kind[c] === KIND.CHANNEL) continue;
    const i = c % NX, j = (c / NX) | 0;
    let s = 0, n = 0;
    for (const e of [i > 0 ? c - 1 : -1, i < NX - 1 ? c + 1 : -1, j > 0 ? c - NX : -1, j < NY - 1 ? c + NX : -1])
      if (e >= 0 && !Number.isNaN(ground[e]) && kind[e] !== KIND.CHANNEL) { s += ground[e]; n++; }
    if (n) next[c] = s / n; else left++;
  }
  ground.set(next);
}
// Intertidal banks: low ground joined to the river (below 0.5 m AHD, under a normal high tide) is river too.
for (let grown = 1; grown;) {
  grown = 0;
  for (let c = 0; c < N; c++) {
    if (kind[c] === KIND.CHANNEL || !(ground[c] < 0.5)) continue;
    const i = c % NX, j = (c / NX) | 0;
    if ((i > 0 && kind[c - 1] === KIND.CHANNEL) || (i < NX - 1 && kind[c + 1] === KIND.CHANNEL) ||
        (j > 0 && kind[c - NX] === KIND.CHANNEL) || (j < NY - 1 && kind[c + NX] === KIND.CHANNEL)) { kind[c] = KIND.CHANNEL; grown++; }
  }
}
// River bed (made up: the survey stops at the water). Banks slope at about 1 in 6 to a 9.8 m deep bed.
const dist = new Float32Array(N).fill(1e9);
for (let c = 0; c < N; c++) if (kind[c] !== KIND.CHANNEL) dist[c] = 0;
for (let sweep = 0; sweep < 2; sweep++) {
  const order = sweep ? [...Array(N).keys()].reverse() : [...Array(N).keys()];
  for (const c of order) {
    if (!dist[c]) continue;
    const i = c % NX, j = (c / NX) | 0, s = sweep ? 1 : -1;
    const a = i + s >= 0 && i + s < NX ? dist[c + s] + R : 1e9;
    const b = j + s >= 0 && j + s < NY ? dist[c + s * NX] + R : 1e9;
    const d = i + s >= 0 && i + s < NX && j + s >= 0 && j + s < NY ? dist[c + s * NX + s] + R * Math.SQRT2 : 1e9;
    dist[c] = Math.min(dist[c], a, b, d);
  }
}
let channel = 0;
for (let c = 0; c < N; c++) if (kind[c] === KIND.CHANNEL) { ground[c] = -Math.min(9.8, 0.8 + dist[c] / 6); channel++; }
log(`river: ${(channel * R * R / 1e4).toFixed(1)} ha of channel cells; ${ponds} small voids filled as ground`);

// ---- OpenStreetMap (read above, with the ground) ----

// Counts of 1 m pixels per model cell covered by each layer, so a cell takes a kind when mostly covered.
const cover = () => new Uint8Array(N);
const addTo = cov => (x, y) => { const c = ((y / R) | 0) * NX + ((x / R) | 0); if (cov[c] < 255) cov[c]++; };

// Parks and green space.
const GREEN = t => ["park", "garden", "pitch", "playground", "golf_course", "nature_reserve", "dog_park"].includes(t.leisure) ||
  ["grass", "recreation_ground", "meadow", "village_green", "cemetery", "forest", "flowerbed"].includes(t.landuse) ||
  ["wood", "scrub", "grassland", "heath"].includes(t.natural);
const parkCov = cover();
for (const a of areas(osm, GREEN)) fillRings([...a.outer, ...a.inner].map(local), W1, H1, 1, addTo(parkCov));

// Roads at ground level, as strokes of a typical width by class (bridges and tunnels left out; WIDTH is above).
const roadCov = cover();
const bridges = [];
// For drawing only (src/world/streets.js): carriageway centrelines with class, lanes, one-way and width;
// pedestrian crossings; and footpaths along streets (for street trees and lights). Not seen by the model.
const DRIVE = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
  "service", "busway", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]);
const roads = [], crossings = [], walks = [];
// Junctions, signals and crossings, from the road graph and its tagged nodes (drawing only, streets.js):
// a node where three or more road segments meet (driveways, car park aisles and tunnels left out) is a junction;
// each road gets the stretches along it to leave unmarked there (`j`: arc length and half length, the widest
// other road's half kerb width plus 1.5 m), and stop lines where OSM maps traffic signals at the stop line with
// the direction of travel they face (`sl`: arc length, 1 with the way, −1 against it). Crossings are the
// highway=crossing nodes on a road: [x, y, road dx, dy, kerb width, kind] with kind 1 zebra, 2 at signals;
// unmarked ones are left out.
const isDrive = t => DRIVE.has(t.highway) && !(t.highway === "service" && t.service && t.service !== "alley")
  && !((t.tunnel && t.tunnel !== "no") || +t.layer < 0 || t.covered === "yes") && t.area !== "yes";
const segs = new Map(), atNode = new Map();
for (const w of osm.ways.values()) if (isDrive(w.tags)) w.nds.forEach((id, k) => {
  segs.set(id, (segs.get(id) || 0) + (k > 0) + (k < w.nds.length - 1));
  if (!atNode.has(id)) atNode.set(id, []); atNode.get(id).push(w);
});
const halfK = w => carriageway(w.tags).k / 2;
const crossKind = t => {
  const m = t["crossing:markings"];
  if (t.crossing === "traffic_signals") return m === "no" ? 0 : 2;
  if (m === "no" || t.crossing === "unmarked" || t.crossing === "no") return 0;
  return ["zebra", "marked", "uncontrolled"].includes(t.crossing) || ["zebra", "yes", "ladder"].includes(m) ? 1 : 0;
};
const seenCrossing = new Set(); let nJ = 0, nStop = 0; const nCross = [0, 0, 0];
const atGrade = underBridge(osm, wayCoords, toLocal);   // covered ways under a bridge: streets, not tunnels (roads.mjs)
for (const w of osm.ways.values()) {
  const t = w.tags, hw = t.highway, rail = t.railway;
  const isBridge = isBridgeWay(t), isTunnel = (t.tunnel && t.tunnel !== "no") || ((+t.layer < 0 || t.covered === "yes") && !atGrade.has(w.id));
  if (isBridge) {
    const c = wayCoords(osm, w);
    // A road bridge that cars drive (traffic.js runs them on over the deck) carries its lanes as a road does.
    const drive = !rail && DRIVE.has(hw) && !(hw === "service" && t.service && t.service !== "alley");
    const lanes = Math.max(1, Math.round(+t.lanes || (hw === "service" ? 1 : 2)));
    if (c) bridges.push({ kind: rail ? "rail" : ["footway", "cycleway", "path", "pedestrian"].includes(hw) ? "foot" : "road",
      w: bridgeWidth(t), layer: +t.layer || 1, name: t.name || t["bridge:name"] || "", pts: local(c).map(r1),
      ...(t.footway === "sidewalk" ? { sw: 1 } : {}),
      ...(drive ? { c: hw.replace("_link", ""), l: lanes, o: t.oneway === "yes" || t.junction === "roundabout" || hw === "motorway" ? 1 : 0,
        ...carriageway(t), ...(t.oneway !== "yes" && +t["lanes:forward"] > 0 && +t["lanes:forward"] < lanes ? { f: +t["lanes:forward"] } : {}) } : {}) });
    continue;
  }
  if (hw && !isTunnel && t.area !== "yes") {
    const c = wayCoords(osm, w);
    if (c && DRIVE.has(hw) && !(hw === "service" && t.service && t.service !== "alley")) {
      const lanes = Math.max(1, Math.round(+t.lanes || (hw === "service" || hw === "living_street" ? 1 : 2)));
      const p = local(c).map(r1).flat(), o = t.oneway === "yes" || t.junction === "roundabout" || hw === "motorway" ? 1 : 0;
      const rd = { c: hw.replace("_link", ""), l: lanes, o, w: WIDTH[hw] ?? (hw === "busway" ? 8 : 6), ...carriageway(t), p };
      if (!o && +t["lanes:forward"] > 0 && +t["lanes:forward"] < lanes) rd.f = +t["lanes:forward"];
      const j = [], sl = [], n = p.length / 2;
      for (let i = 0, s = 0; i < n; i++) {
        if (i) s += Math.hypot(p[2 * i] - p[2 * i - 2], p[2 * i + 1] - p[2 * i - 1]);
        const id = w.nds[i], nt = osm.nodeTags.get(id);
        if (segs.get(id) >= 3) { j.push(r1(s), r1(Math.max(...atNode.get(id).filter(o => o !== w).map(halfK), 0) + 1.5)); nJ++; }
        if (nt?.highway === "traffic_signals") {
          const d = nt["traffic_signals:direction"] || nt.direction;
          if (d === "forward" || d === "backward") { sl.push(r1(s), d === "forward" ? 1 : -1); nStop++; }
        }
        if (nt?.highway === "crossing" && !seenCrossing.has(id) && n > 1) {
          seenCrossing.add(id);
          const kind = crossKind(nt); nCross[kind]++;
          const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
          const dx = p[2 * b] - p[2 * a], dy = p[2 * b + 1] - p[2 * a + 1], L = Math.hypot(dx, dy) || 1;
          if (kind) crossings.push([p[2 * i], p[2 * i + 1], r1(dx / L * 100) / 100, r1(dy / L * 100) / 100, rd.k, kind]);
        }
      }
      if (j.length) rd.j = j;
      if (sl.length) rd.sl = sl;
      roads.push(rd);
    } else if (c && hw === "footway" && t.footway === "sidewalk") walks.push(local(c).map(r1).flat());
  }
  if (!hw || isTunnel || !(hw in WIDTH)) continue;
  const c = wayCoords(osm, w);
  if (!c) continue;
  const pts = []; for (const [lon, lat] of c) pts.push(...toLocal(lon, lat));
  if (t.area === "yes") fillRings([pts], W1, H1, 1, addTo(roadCov));
  else strokeLine(pts, (WIDTH[hw] + (+t.lanes > 2 ? (+t.lanes - 2) * 3 : 0)) / 2, W1, H1, 1, addTo(roadCov));
}
for (const a of areas(osm, t => t["area:highway"] || (t.highway === "pedestrian" && t.area === "yes") || t.amenity === "parking" && t.parking === "surface"))
  fillRings([...a.outer, ...a.inner].map(local), W1, H1, 1, addTo(roadCov));

// Buildings. Outlines block water; building:part pieces (where mapped) carry the 3D shape of towers.
const num = s => { if (s == null) return NaN; const v = parseFloat(String(s).replace(",", ".")); return /ft|'/.test(s) ? v * 0.3048 : v; };
function heightOf(t) {
  const h = num(t.height), lv = num(t["building:levels"]);
  const mh = num(t.min_height), mlv = num(t["building:min_level"]);
  const min = Number.isFinite(mh) ? mh : Number.isFinite(mlv) ? mlv * 3.5 : 0;
  if (Number.isFinite(h) && h > 0) return { h, min, src: "osm-height" };
  if (Number.isFinite(lv) && lv > 0) return { h: lv * 3.5 + (num(t["roof:levels"]) || 0) * 2.5, min, src: "osm-levels" };
  const guess = { house: 6, detached: 6, terrace: 7, garage: 3, shed: 3, roof: 5, kiosk: 3, church: 14, cathedral: 22 }[t.building];
  return { h: guess ?? 7, min, src: "guess" };
}
// Heights OSM lacks or has wrong for buildings finished after the 2019 LiDAR, by OSM element; checked 13 Dec 2026.
// Queen's Wharf (heights from Wikipedia's "Queen's Wharf, Brisbane" infobox, whose storeys match OSM's levels;
// CTBUH numbers the towers differently and gives other heights): the Rosewood and Dorsett tower T1 (43 storeys),
// the Star Grand's two curved towers T2 and T3 (26), the Residences T4 at 8 Margaret Street (63). The podium is
// "seven storeys" with no height published: 30 m over its lowest ground is an estimate. T5 (about 250 m, due
// 2027) and T6 aren't mapped in OSM yet, so they're missing.
const KNOWN = {
  w1017694360: { h: 190, name: "Rosewood and Dorsett" },
  w1267671508: { h: 101, name: "The Star Grand" },
  w1267671509: { h: 101, name: "The Star Grand" },
  w1267671507: { h: 231.1, name: "Queen's Wharf Residences" },
  r18377129: { h: 30, name: "Queen's Wharf", estimate: 1 },
};
const blocked = t => t.building !== "roof" && t.location !== "underground" && !(+t.layer < 0) && !(num(t.min_height) > 0) && !(num(t["building:min_level"]) > 0);
const bldCov = cover();

// Base: a low percentile of the 1 m ground inside the footprint, so a building on a slope reaches the ground.
function baseOf(rings) {
  const v = [];
  fillRings(rings, W1, H1, 1, (x, y) => { const e = z19[y * W1 + x]; if (!Number.isNaN(e)) v.push(e); });
  if (!v.length) { const [x, y] = [rings[0][0], rings[0][1]]; const e = z19[Math.min(H1 - 1, Math.max(0, y | 0)) * W1 + Math.min(W1 - 1, Math.max(0, x | 0))]; return Number.isNaN(e) ? 2 : e; }
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length * 0.1)];
}

// What OSM says a building is, for its facade (src/world/city.js; the model never reads these): `use` res (apartments,
// houses), hotel, off (offices, commercial), ret (shops), civ (churches, public buildings, museums), edu, park (car
// parks) or svc (sheds, garages, industry), from the building tag and the amenity, tourism and shop tags on the outline;
// `lv` building:levels; `mat` building:material; `col` building:colour. Most buildings are tagged only
// building=yes or carry no level count, and city.js falls back on height.
const USE = { apartments: "res", residential: "res", house: "res", detached: "res", terrace: "res", semidetached_house: "res", dormitory: "res",
  hotel: "hotel", commercial: "off", office: "off", retail: "ret", supermarket: "ret", kiosk: "ret",
  church: "civ", cathedral: "civ", chapel: "civ", government: "civ", public: "civ", civic: "civ", museum: "civ", train_station: "civ", transportation: "civ",
  university: "edu", college: "edu", school: "edu", parking: "park", garage: "svc", garages: "svc", service: "svc", industrial: "svc", warehouse: "svc", shed: "svc" };
// OSM's building:material, as the facade reads it (others, such as "mud" on the Skytower, are left out).
const MATERIAL = { glass: "glass", brick: "brick", concrete: "concrete", stone: "stone", sandstone: "sandstone", granite: "stone",
  metal: "metal", steel: "metal", aluminium: "metal", plaster: "render", render: "render", stucco: "render", wood: "timber", timber: "timber" };
const CIVIC = ["courthouse", "library", "townhall", "arts_centre", "theatre", "conference_centre", "police", "community_centre", "place_of_worship"];
function facts(t) {
  const use = ["hotel", "hostel", "motel"].includes(t.tourism) ? "hotel" : t.tourism === "apartment" ? "res"
    : CIVIC.includes(t.amenity) || ["museum", "gallery"].includes(t.tourism) ? "civ" : t.amenity === "parking" ? "park"
    : t.shop ? "ret" : USE[t.building] || USE[t["building:part"]];
  const lv = num(t["building:levels"]), o = {};
  if (use) o.use = use;
  if (lv > 0) o.lv = lv;
  const mat = MATERIAL[t["building:material"]];
  if (mat) o.mat = mat;
  if (t["building:colour"]) o.col = t["building:colour"];
  if ((t.heritage && t.heritage !== "no") || t.historic === "yes" || t.historic === "building") o.osmHer = 1;
  if (t.wikipedia || t.wikidata) o.wiki = t.wikidata || 1;
  const yr = parseInt(t.start_date);
  if (yr > 1800) o.yr = yr;
  return o;
}

const outlines = [], parts = [];
for (const a of areas(osm, t => (t.building && t.building !== "no") || (t["building:part"] && t["building:part"] !== "no"))) {
  const clip = list => list.map(local).map(r => clipRing(r, W1, H1)).filter(r => r.length >= 6);
  const outer = clip(a.outer), inner = clip(a.inner), rings = [...outer, ...inner];
  if (!outer.length || Math.abs(ringArea(outer[0])) < 4) continue;
  const isPart = !(a.tags.building && a.tags.building !== "no");
  const known = KNOWN[a.id];
  const { h, min, src } = known ? { h: known.h, min: 0, src: known.estimate ? "estimate" : "known" } : heightOf(a.tags);
  const rec = { id: a.id, h: r1(h), mh: r1(min), base: r1(baseOf(rings)), src, name: known?.name || a.tags.name || "", part: isPart,
    osm: a.id, kind: a.tags.building || a.tags["building:part"], rings: rings.map(r => r.map(r1)), outerN: outer.length, ...facts(a.tags) };
  (isPart ? parts : outlines).push(rec);
  if (!isPart && blocked(a.tags)) fillRings(rings, W1, H1, 1, addTo(bldCov));
}
// An outline whose area is covered by parts is drawn by its parts instead (OSM simple 3D buildings). Where its
// parts cover less than 90% of it (often only a tower mapped on a podium, or a wing of a hall), it is drawn as well,
// and they stand on it: hiding it lost 9 ha of podiums and halls, the Convention Centre's among them.
for (const p of parts) {
  const r = p.rings[0];
  let cx = 0, cy = 0; for (let k = 0; k < r.length; k += 2) { cx += r[k]; cy += r[k + 1]; }
  cx /= r.length / 2; cy /= r.length / 2;
  const o = outlines.find(o => pointInRings(cx, cy, o.rings));
  if (o) { (o.parts ||= []).push(p); if (!o.name && p.name) o.name = p.name; }
}
{
  const own = new Int32Array(W1 * H1).fill(-1), got = new Int32Array(W1 * H1).fill(-1);
  outlines.forEach((o, k) => {
    if (!o.parts) return;
    let area = 0, cov = 0;
    fillRings(o.rings, W1, H1, 1, (x, y) => { own[y * W1 + x] = k; area++; });
    for (const p of o.parts) fillRings(p.rings, W1, H1, 1, (x, y) => { const c = y * W1 + x; if (own[c] === k && got[c] !== k) { got[c] = k; cov++; } });
    o.partCover = area ? cov / area : 1;
  });
  const shown = outlines.filter(o => o.parts && o.partCover < 0.9);
  log(`outlines with parts: ${outlines.filter(o => o.parts).length}; ${shown.length} drawn as well (parts cover under 90%, ${(shown.reduce((s, o) => s + Math.abs(ringArea(o.rings[0])) * (1 - o.partCover), 0) / 1e4).toFixed(1)} ha left uncovered)`);
}
facades();

// ---- Facade facts that need the whole map (src/world/city.js; the model never reads these) ----
// `her`: the building stands on a heritage or character site in Council's City Plan (data-raw/cbd/heritage.geojson,
// from fetch.mjs): 1 State heritage place, 2 local heritage place, 3 commercial character or pre-1911 building, where
// at least half its footprint lies on one; else 2 when OSM tags it heritage or historic. Sites are land lots: on a lot
// of over a hectare (QUT's campus, the Cultural Centre, the Botanic Gardens, Queen's Wharf) only a building OSM links
// to Wikipedia or Wikidata counts, and a tower on a small heritage lot is marked too (city.js keeps tall ones modern).
// `yr`: the year it was built, from OSM's start_date or Wikidata (data-raw/cbd/wikidata.json, fetch.mjs), where known;
// city.js draws a listed building built from 1940 on (QPAC, the Art Gallery) as modern. `shop`: shops, cafes, restaurants,
// bars and banks mapped as points inside it (OSM; their names are listed as `sn`, tools/cbd/shopnames.mjs). `door`:
// [x, y, nx, ny], the middle of the wall that faces the nearest street (a road, pedestrian street or mapped footpath)
// with no building in between, and its outward normal; left out when no street lies within about 45 m of a free wall.
function facades() {
  const all = [...outlines, ...parts];
  const her = new Uint8Array(W1 * H1), wpath = new URL("wikidata.json", RAW);
  const years = fs.existsSync(wpath) ? JSON.parse(fs.readFileSync(wpath)) : {};
  for (const b of all) if (!b.yr && years[b.wiki]) b.yr = years[b.wiki];
  const hpath = new URL("heritage.geojson", RAW);
  if (fs.existsSync(hpath)) {
    const BIT = { state: 1, local: 2, character: 4, pre1911: 4 }, gj = JSON.parse(fs.readFileSync(hpath));
    for (const f of gj.features) {
      const polys = f.geometry?.type === "Polygon" ? [f.geometry.coordinates] : f.geometry?.coordinates || [];
      for (const p of polys) {
        const rings = p.map(r => r.flatMap(([e, n]) => [e - AREA.E0, AREA.N0 + AREA.H - n]));
        const big = Math.abs(ringArea(rings[0])) > 1e4 ? 8 : 0;   // 8: on a lot over a hectare
        fillRings(rings, W1, H1, 1, (x, y) => { her[y * W1 + x] |= BIT[f.properties.layer] | big; });
      }
    }
  } else log("heritage.geojson missing (node tools/cbd/fetch.mjs heritage): no heritage marks");
  const nHer = [0, 0, 0, 0];
  for (const b of all) {
    let n = 0; const c = [0, 0, 0];
    fillRings(b.rings, W1, H1, 1, (x, y) => { n++; const v = her[y * W1 + x]; if (v & 8 && !b.wiki) return; if (v & 1) c[0]++; if (v & 2) c[1]++; if (v & 4) c[2]++; });
    const k = c.findIndex(v => n && v >= 0.5 * n);
    if (k >= 0) b.her = k + 1; else if (b.osmHer) b.her = 2;
    if (b.her && !b.part) nHer[b.her]++;
  }
  log(`heritage: ${nHer[1]} outlines on State heritage places, ${nHer[2]} local (or tagged in OSM), ${nHer[3]} commercial character or pre-1911`);

  // Shops and the like mapped as points inside an outline.
  const pois = [];
  for (const [id, t] of osm.nodeTags) if (t.shop || SHOPLIKE.includes(t.amenity)) { const p = osm.nodes.get(id); if (p) pois.push(toLocal(...p)); }
  let nShop = 0;
  for (const o of outlines) {
    const r = o.rings[0]; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); }
    const n = pois.filter(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && pointInRings(x, y, o.rings)).length;
    if (n) { o.shop = n; nShop++; }
  }
  // OSM parts take their outline's use and shops where they have none of their own.
  for (const o of outlines) for (const p of o.parts || []) { if (!p.use && o.use) p.use = o.use; }

  // Streets at 1 m (centrelines 2 m wide, pedestrian areas filled; bridges and tunnels left out), then the distance
  // to them; buildings at 1 m (canopies left out).
  const street = new Float32Array(W1 * H1).fill(1e9), solid = new Uint8Array(W1 * H1);
  const STREET = new Set([...DRIVE, "pedestrian", "living_street"]);
  for (const w of osm.ways.values()) {
    const t = w.tags, hw = t.highway;
    if (!hw || (t.bridge && t.bridge !== "no") || (t.tunnel && t.tunnel !== "no") || +t.layer < 0 || t.covered === "yes") continue;
    if (!(STREET.has(hw) && !(hw === "service" && t.service && t.service !== "alley")) && !(hw === "footway" && t.footway === "sidewalk")) continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const p = []; for (const [lon, lat] of c) p.push(...toLocal(lon, lat));
    const at = (x, y) => { street[y * W1 + x] = 0; };
    if (t.area === "yes") fillRings([p], W1, H1, 1, at); else strokeLine(p, 1, W1, H1, 1, at);
  }
  for (const a of areas(osm, t => t["area:highway"] || (t.highway === "pedestrian" && t.area === "yes")))
    fillRings(a.outer.map(local), W1, H1, 1, (x, y) => { street[y * W1 + x] = 0; });
  for (let pass = 0; pass < 2; pass++) {            // chamfer distance, 1 and √2
    const s = pass ? -1 : 1;
    for (let y = pass ? H1 - 1 : 0; y >= 0 && y < H1; y += s) for (let x = pass ? W1 - 1 : 0; x >= 0 && x < W1; x += s) {
      const c = y * W1 + x; let d = street[c];
      if (x - s >= 0 && x - s < W1) d = Math.min(d, street[c - s] + 1);
      if (y - s >= 0 && y - s < H1) {
        d = Math.min(d, street[c - s * W1] + 1);
        if (x - s >= 0 && x - s < W1) d = Math.min(d, street[c - s * W1 - s] + Math.SQRT2);
        if (x + s >= 0 && x + s < W1) d = Math.min(d, street[c - s * W1 + s] + Math.SQRT2);
      }
      street[c] = d;
    }
  }
  for (const b of all) if (b.kind !== "roof") fillRings(b.rings, W1, H1, 1, (x, y) => { solid[y * W1 + x] = 1; });
  const px = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? -1 : j * W1 + i; };
  let nDoor = 0;
  for (const o of outlines) {
    if (o.kind === "roof") continue;
    const outer = o.rings.slice(0, o.outerN);
    let best = null;
    for (const r of outer) {
      const n = r.length / 2;
      for (let k = 0; k < n; k++) {
        const ax = r[2 * k], ay = r[2 * k + 1], bx = r[2 * ((k + 1) % n)], by = r[2 * ((k + 1) % n) + 1], L = Math.hypot(bx - ax, by - ay);
        if (L < 2.5) continue;
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        let nx = (by - ay) / L, ny = -(bx - ax) / L;
        if (pointInRings(mx + nx * 0.3, my + ny * 0.3, o.rings)) { nx = -nx; ny = -ny; }
        // March out from the wall: the score is the steps taken plus the street's distance there, so a wall that
        // looks straight at a street scores its distance to it. A building in the way stops the march (a party wall
        // stops it at once).
        let score = Infinity;
        for (let s = 1; s <= 40; s++) {
          const c = px(mx + nx * s, my + ny * s);
          if (c < 0 || solid[c]) break;
          score = Math.min(score, s + street[c]);
        }
        score -= Math.min(L, 20) * 0.1;          // a long frontage over a short return, other things equal
        if (!best || score < best.score) best = { score, door: [r1(mx), r1(my), Math.round(nx * 100) / 100, Math.round(ny * 100) / 100] };
      }
    }
    if (best && best.score < 45) { o.door = best.door; nDoor++; }
  }
  log(`facades: ${nShop} outlines with shops mapped inside, ${nDoor} doors facing a street; uses ${Object.entries(all.reduce((m, b) => (b.part || (m[b.use || "?"] = (m[b.use || "?"] || 0) + 1), m), {})).map(([k, v]) => `${v} ${k}`).join(", ")}`);
}

// ---- Facade facts: what this building itself looks like, where anyone knows (city.js `styleFor`) ----
// Per outline (a tower tier takes its outline's): `wc` wall colour "#rrggbb"; `mat` material (glass, concrete,
// sandstone, stone, brick, render, metal, timber); `gs` glass share of the upper walls, 0–1; `win` window rhythm
// [bay m, window width as a share of the bay, window height as a share of the storey]; `st` storey height, m; `lv`
// storeys; `bal` balcony depth, m (0: none). Left out where nothing is known, and city.js then draws the building by
// its type as before. From, in order of trust:
//   SEEN  read by eye off a Wikimedia Commons photo of the building (the file Wikidata links, P18), as reference
//         only: no photo is used as a texture. Keyed by Wikidata item.
//   data-raw/cbd/facade-measured.json  measured by walls.mjs: glass share and storey height from the 2019 LiDAR's
//         returns off the walls, wall colour off the 2022 aerial photo where a tower's sunlit wall shows.
//   OSM   building:material, building:colour (kept as `col`, mixed half way into the palette), building:levels.
//   Wikidata (data-raw/cbd/wikidata-facts.json, fetch.mjs wikifacts; CC0): floors above ground (P1101) where OSM
//         has no levels, and material (P186).
// Council's heritage citations would say more of the old buildings, but they are licensed for non-commercial use
// only, so they aren't used.
const SEEN = {
  // Curtain walls
  Q4652700: { gs: 0.95, wc: "#8a7556", mat: "glass", win: [1.5, 0.95, 0.88] },   // AMP Place: bronze mirror glass
  Q7974089: { gs: 0.9, wc: "#3f6e8a", mat: "glass", win: [1.5, 0.96, 0.8] },     // Waterfront Place: blue-green glass, banded
  Q7603395: { gs: 0.92, wc: "#2e4a68", mat: "glass" },                           // State Law Building: dark blue glass
  Q112206622: { gs: 0.95, wc: "#3d6c75", mat: "glass" },                         // Brisbane Club Tower: green-blue glass
  Q4596031: { gs: 0.9, wc: "#8b7b64", mat: "glass", win: [1.5, 0.85, 0.88] },    // 1 William Street: bronze glass, fins
  Q4631224: { gs: 0.85, wc: "#41709c", mat: "glass" },                           // Brisbane Skytower: blue glass
  Q4968615: { gs: 0.7, wc: "#3a3c40", mat: "glass", win: [1.5, 0.96, 0.62] },    // Brisbane Square: charcoal glass in bands
  Q4632527: { gs: 0.65, wc: "#4b4e53", win: [1.5, 0.92, 0.72] },                 // 275 George Street: grey piers, glass between
  Q2050653: { gs: 0.8, wc: "#86a99b", mat: "glass" },                            // State Library: green glass and fins
  // Solid walls with windows
  Q7338447: { gs: 0.45, wc: "#e9e7e1", mat: "concrete", win: [1.5, 0.96, 0.45], bal: 0 },   // Riverside Centre: white, dark ribbon windows
  Q5061672: { gs: 0.5, wc: "#d9dcde", mat: "metal", win: [1.5, 0.96, 0.48], bal: 0 },       // Central Plaza 1: silver bands, dark ribbons
  Q111407783: { gs: 0.35, wc: "#e4e2dc", mat: "concrete", win: [1.5, 0.55, 0.52], bal: 0 },  // Sofitel: white, small punched windows
  Q4547314: { gs: 0.4, wc: "#e2e0da", mat: "concrete", win: [1.5, 0.62, 0.6], bal: 0 },     // 111 George Street: white grid
  Q4968590: { gs: 0.6, wc: "#e6e6e3" },                                                     // Magistrates Court: white, glass
  Q7270943: { gs: 0.5, wc: "#d8d9d6" },                                                     // Gallery of Modern Art
  Q7270976: { gs: 0.05, wc: "#e5e0d5", mat: "concrete", bal: 0 },                           // QPAC: off-white concrete, few windows
  Q7270900: { gs: 0.15, wc: "#d9d2c3", mat: "concrete", bal: 0 },                           // Queensland Art Gallery
  Q1537684: { gs: 0.25, wc: "#dcd8cf", mat: "concrete" },                                   // Queensland Museum
  // Old buildings: stone and render
  Q4968552: { wc: "#d6b88b", mat: "sandstone" },   // City Hall
  Q7836792: { wc: "#e0d6c0", mat: "sandstone" },   // Treasury Building
  Q7836793: { wc: "#ddcfb3", mat: "sandstone" },   // Treasury (Lands Administration) Building
  Q5532113: { wc: "#ccb38b", mat: "sandstone" },   // General Post Office
  Q1146279: { wc: "#d3bf99", mat: "sandstone" },   // Customs House
  Q153825: { wc: "#b9967f", mat: "sandstone" },    // Parliament House
  Q7085088: { wc: "#d7c69f", mat: "sandstone" },   // Old State Library
  Q5152612: { wc: "#cbb793", mat: "sandstone" },   // Commissariat Store
  Q19873296: { wc: "#d8c39f", mat: "sandstone" },  // Family Services Building
  Q19872851: { wc: "#d8c7a5", mat: "sandstone" },  // Department of Primary Industries Building
  Q6721722: { wc: "#d5b68e", mat: "sandstone" },   // MacArthur Chambers
  Q19817728: { wc: "#e2dbc5", mat: "render" },     // Anzac Square Building
};
// The same, by OSM element, where OSM's Wikidata link sits on another outline.
const SEEN_OSM = {
  w140809008: { wc: "#d5b68e", mat: "sandstone" },   // MacArthur Chambers (the link is on Macarthur Central, the arcade)
};
const WIKI_MAT = { sandstone: "sandstone", brick: "brick", concrete: "concrete", glass: "glass", granite: "stone", stone: "stone", steel: "metal" };
const FACT_KEYS = ["wc", "mat", "gs", "win", "st", "lv", "bal"];
function facadeFacts() {
  const all = [...outlines, ...parts], read = name => { const p = new URL(name, RAW); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p)) : {}; };
  const wiki = read("wikidata-facts.json"), measured = read("facade-measured.json");
  for (const b of all) {
    const src = b.fsrc = {};
    for (const k of FACT_KEYS) if (b[k] != null) src[k] = "OSM";
    const w = typeof b.wiki === "string" ? wiki[b.wiki] : null;
    if (w?.floors && b.lv == null) { b.lv = w.floors; src.lv = "Wikidata"; }
    const wm = w?.material?.map(m => WIKI_MAT[m.toLowerCase()]).find(Boolean);
    if (wm && b.mat == null) { b.mat = wm; src.mat = "Wikidata"; }
    const m = measured[b.osm] || {};
    for (const [k, why] of [["gs", "LiDAR wall returns"], ["wc", "aerial photo"]]) if (m[k] != null) { b[k] = m[k]; src[k] = why; }
    if (m.st != null && b.lv == null) { b.st = m.st; src.st = "LiDAR storey spacing"; }
    const seen = SEEN_OSM[b.osm] || (typeof b.wiki === "string" ? SEEN[b.wiki] : null);
    if (seen) for (const [k, v] of Object.entries(seen)) { b[k] = v; src[k] = "Commons photo"; }
  }
  const outl = outlines.filter(o => !o.parts || o.partCover < 0.9), count = k => outl.filter(o => o.fsrc[k]).length;
  log(`facade facts (outlines drawn): ${FACT_KEYS.map(k => `${k} ${count(k)}`).join(", ")} of ${outl.length}; the rest by type`);
}
// Every outline and part with what decides each fact (a source, or "rule": its type), into data-raw/cbd/facade-facts.csv.
function writeFactReport(list) {
  if (process.env.CBD_OUT) return;
  const rows = [["index", "osm", "name", "osm_height", ...FACT_KEYS.flatMap(k => [k, `${k}_from`])]];
  list.forEach((b, i) => rows.push([i, b.osm, JSON.stringify(b.name || ""), b.h, ...FACT_KEYS.flatMap(k => [b[k] == null ? "" : JSON.stringify(b[k]).replace(/,/g, " "), b.fsrc?.[k] || "rule"])]));
  fs.writeFileSync(new URL("facade-facts.csv", RAW), rows.map(r => r.join(",")).join("\n"));
}

// ---- Kinds: channel > building > road > park > ground (by share of the cell's 25 pixels) ----
let counts = { b: 0, r: 0, p: 0 };
for (let c = 0; c < N; c++) {
  if (kind[c] === KIND.CHANNEL) continue;
  if (bldCov[c] >= 0.52 * R * R) { kind[c] = KIND.BUILDING; counts.b++; }          // 13, 10 and 13 of 25 at 5 m
  else if (roadCov[c] >= 0.4 * R * R) { kind[c] = KIND.ROAD; counts.r++; }
  else if (parkCov[c] >= 0.52 * R * R) { kind[c] = KIND.PARK; counts.p++; }
}
log(`cells: ${counts.b} building, ${counts.r} road, ${counts.p} park, ${channel} river of ${N}`);

// ---- Junctions laid out by hand (src/world/junctions.js): ground under the Turbot Street viaduct level with the
// lower roads, and Ann Street's corner. Open cells only (a building's base and the drawn walls keep their survey
// ground); all above 13 m AHD, so no flood reaches them. The drains keep the ground as it was (`handLaid`). ----
const handLaid = new Map();
{
  let n = 0;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const c = j * NX + i; if (kind[c] === KIND.BUILDING || kind[c] === KIND.CHANNEL) continue;
    const z = fillLevel((i + 0.5) * R, (j + 0.5) * R); if (z == null) continue;
    handLaid.set(c, ground[c]); ground[c] = z; n++;
  }
  log(`ground: ${n} cells laid by hand at junctions`);
}

// ---- Council flood extents, as bits per cell ----
const floods = new Uint8Array(N);
const EVENTS = [[2022, 1], [2011, 2], [1974, 4]];
for (const [year, bit] of EVENTS) {
  const gj = JSON.parse(fs.readFileSync(new URL(`flood-${year}.geojson`, RAW)));
  let n = 0;
  for (const f of gj.features) {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const p of polys) {
      const mark = new Set();
      fillRings(p.map(local), NX, NY, R, (i, j) => { const c = j * NX + i; if (mark.has(c)) mark.delete(c); else mark.add(c); });
      for (const c of mark) floods[c] |= bit;
    }
  }
  for (let c = 0; c < N; c++) if (floods[c] & bit && kind[c] !== KIND.CHANNEL) n++;
  log(`flood ${year}: ${(n * R * R / 1e4).toFixed(1)} ha of land inside the Council extent`);
}

// ---- Outputs ----
const zcm = new Int16Array(N);
for (let c = 0; c < N; c++) zcm[c] = Math.round(ground[c] * 100);
fs.writeFileSync(new URL("grid.bin", OUT), Buffer.concat([Buffer.from(zcm.buffer), Buffer.from(kind), Buffer.from(floods)]));

facadeFacts();
const keep = [...outlines, ...parts].map(b => {
  const o = { h: b.h, base: b.base, src: b.src, rings: b.rings };
  if (b.outerN > 1) o.n = b.outerN;      // rings[0 .. n-1] are outer rings, the rest holes (default n = 1)
  if (b.mh) o.mh = b.mh;
  if (b.name) o.name = b.name;
  if (b.part) o.part = 1;
  if (b.parts && b.partCover >= 0.9) o.hidden = 1;   // drawn by its parts
  else if (b.parts) o.withParts = 1;                 // drawn, with its parts standing on it
  if (b.kind === "roof") o.open = 1;     // a canopy: water passes under
  for (const k of ["use", "lv", "mat", "col", "her", "yr", "shop", "door"]) if (b[k] != null) o[k] = b[k];   // facades (facades() above)
  for (const k of ["wc", "gs", "win", "st", "bal"]) if (b[k] != null) o[k] = b[k];                       // facade facts (facadeFacts())
  // Wall colours read off the 2022 aerial photo are CC BY-NC like the photo, so they go in a file of their own
  // (wallcolours.json below): buildings.json is ODbL, and an ODbL file can't carry non-commercial data.
  if (b.fsrc?.wc === "aerial photo") delete o.wc;
  return o;
});
const photoWalls = {};
[...outlines, ...parts].forEach((b, i) => { if (b.fsrc?.wc === "aerial photo") photoWalls[i] = b.wc; });
fs.writeFileSync(new URL("wallcolours.json", OUT), JSON.stringify({
  sources: "Wall colours read off the State of Queensland's Brisbane CBD 2022 orthophoto (tools/cbd/walls.mjs), keyed by index in buildings.json",
  licence: "CC BY-NC 4.0 (https://creativecommons.org/licenses/by-nc/4.0/): non-commercial use only. © State of Queensland",
  wc: photoWalls,
}));
// Shop names (`sn`), for the signs over the shopfronts: OSM's named shops on the building drawn where they stand.
log(`shop names: ${assignShopNames(shopPois(osm), keep)} named shops and the like inside a drawn building`);
fs.writeFileSync(new URL("buildings.json", OUT), JSON.stringify(keep));
// The OSM element of each, in the same order, for tools that measure buildings (walls.mjs); not shipped.
if (!process.env.CBD_OUT) fs.writeFileSync(new URL("building-ids.json", RAW), JSON.stringify([...outlines, ...parts].map(b => b.osm)));
writeFactReport([...outlines, ...parts]);

const trees = osm.trees.map(([lon, lat]) => toLocal(lon, lat).map(r1)).filter(([x, y]) => x > 0 && y > 0 && x < W1 && y < H1);
log(`roads: ${nJ} junction cuts, ${nStop} stop lines at signals; crossings on roads: ${nCross[2]} at signals, ${nCross[1]} zebra, ${nCross[0]} unmarked (not drawn)`);
fs.writeFileSync(new URL("features.json", OUT), JSON.stringify({ bridges, trees, roads, crossings, walks }));


// ---- River centreline and river distance (AMTD) ----
// The Brisbane River's OSM ways, chained in flow order and measured along the line. AMTD (adopted middle
// thread distance: km upstream of the mouth) is anchored to the bridge AMTDs printed in the Brisbane River
// Catchment Flood Study (Milestone Report 3, BMT WBM 2015, structure sheets), by the mean offset where each
// bridge crosses the line. The model uses it to slope the held river (src/sim/terrain.js).
const AMTD_BRIDGES = { "Bradfield Highway": 21.74, "Pacific Motorway": 24.09, "Goodwill Bridge": 24.26, "Kurilpa Bridge": 25.705, "William Jolly Bridge": 26.035 };
const GAUGE = toLocal(153.0330, -27.4710);   // Brisbane City gauge 540198, Thornton Street ferry, Kangaroo Point
const river = (() => {
  const parts = [...osm.ways.values()].filter(w => w.tags.waterway === "river" && w.tags.name === "Brisbane River")
    .map(w => wayCoords(osm, w)).filter(Boolean).map(c => c.map(([lon, lat]) => toLocal(lon, lat)));
  const key = p => p[0].toFixed(1) + "," + p[1].toFixed(1);
  let line = parts.shift();
  for (let k; parts.length && (k = parts.findIndex(w => key(w[0]) === key(line[line.length - 1]) || key(w[w.length - 1]) === key(line[0]))) >= 0;) {
    const w = parts.splice(k, 1)[0];
    line = key(w[0]) === key(line[line.length - 1]) ? line.concat(w.slice(1)) : w.concat(line.slice(1));
  }
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  // Where a polyline (flat x,y list) first crosses the river line: distance along the line, or null.
  const cross = pts => {
    for (let a = 2; a < pts.length; a += 2) for (let i = 1; i < line.length; i++) {
      const [px, py] = [pts[a - 2], pts[a - 1]], [qx, qy] = [pts[a], pts[a + 1]], [ax, ay] = line[i - 1], [bx, by] = line[i];
      const d = (qx - px) * (by - ay) - (qy - py) * (bx - ax);
      if (!d) continue;
      const t = ((ax - px) * (by - ay) - (ay - py) * (bx - ax)) / d, u = ((ax - px) * (qy - py) - (ay - py) * (qx - px)) / d;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return s[i - 1] + u * (s[i] - s[i - 1]);
    }
    return null;
  };
  const nearest = ([x, y]) => {
    let best = [Infinity, 0];
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], dx = line[i][0] - ax, dy = line[i][1] - ay, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d < best[0]) best = [d, s[i - 1] + t * (s[i] - s[i - 1])];
    }
    return best[1];
  };
  const fits = [];
  for (const [name, amtd] of Object.entries(AMTD_BRIDGES)) {
    const at = bridges.filter(b => b.name === name).map(b => cross(b.pts)).find(v => v != null);
    if (at != null) fits.push([name, amtd, at]);
  }
  const a0 = fits.reduce((m, [, amtd, at]) => m + amtd + at / 1000, 0) / fits.length;
  for (const [name, amtd, at] of fits) log(`river: ${name} AMTD ${amtd} in the report, ${(a0 - at / 1000).toFixed(3)} on the OSM line`);
  const gauge = +(a0 - nearest(GAUGE) / 1000).toFixed(3);
  log(`river: ${line.length} points, City gauge at AMTD ${gauge} km`);
  return { pts: line.flatMap(p => p.map(r1)), amtd: s.map(v => +(a0 - v / 1000).toFixed(4)), gauge,
    source: "OpenStreetMap centreline; AMTD anchored to bridge AMTDs in the Brisbane River Catchment Flood Study, Milestone Report 3 (BMT WBM 2015)" };
})();

// ---- Stormwater network (drains.mjs). The backflow valves are placed from where Margaret Street meets the river.
const margaret = (() => {
  const pts = [...osm.ways.values()].filter(w => w.tags.name === "Margaret Street" && w.tags.highway)
    .flatMap(w => wayCoords(osm, w) || []).map(([lon, lat]) => toLocal(lon, lat));
  let best = null, bd = Infinity;
  for (const [x, y] of pts) for (let c = 0; c < N; c++) if (kind[c] === KIND.CHANNEL) {
    const d = Math.hypot((c % NX + 0.5) * R - x, (((c / NX) | 0) + 0.5) * R - y); if (d < bd) { bd = d; best = [x, y]; }
  }
  return best;
})();
const drainGround = ground.slice();
for (const [c, z] of handLaid) drainGround[c] = z;
if (!process.env.CBD_DECK_DRAINS) for (const c of new Set([...unDecked.keys()].map(p => (((p / W1) | 0) / R | 0) * NX + ((p % W1) / R | 0)))) {
  const i = c % NX, j = (c / NX) | 0;
  let s = 0, n = 0;
  for (let y = j * R; y < (j + 1) * R; y++) for (let x = i * R; x < (i + 1) * R; x++) {
    const e = unDecked.get(y * W1 + x) ?? z19[y * W1 + x];
    if (!Number.isNaN(e)) { s += e; n++; }
  }
  drainGround[c] = s / n;
}
const drains = buildDrains({ raw: RAW, ground: drainGround, kind, margaret });
for (const line of drains.log) log(line);
fs.writeFileSync(new URL("drains.json", OUT), JSON.stringify(drains.json));
const gauge = buildGauge(RAW, river.gauge);
for (const line of gauge.log) log(line);
fs.writeFileSync(new URL("gauge.json", OUT), JSON.stringify(gauge.json));
writeSlope(RAW, gauge);

const src = {}; for (const b of keep) src[b.src] = (src[b.src] || 0) + 1;
const meta = {
  name: "Brisbane CBD", built: new Date().toISOString().slice(0, 10),
  crs: "EPSG:7856 (GDA2020 / MGA zone 56)", origin: { east: AREA.E0, north: AREA.N0 + AREA.H }, width: AREA.W, height: AREA.H,
  NX, NY, DX: R, grid: { z: "Int16 cm AHD", kind: "Uint8", floods: "Uint8 bits", order: "z, kind, floods; rows from north" },
  kinds: KIND, floods: { 2022: { bit: 1, peak: 3.85 }, 2011: { bit: 2, peak: 4.46 }, 1974: { bit: 4, peak: 5.45 } },
  buildings: { count: keep.length, sources: src }, river,
  sources: [
    { what: "Ground", from: "Queensland LiDAR Data - Brisbane 2019 Project, 1 m DEM (2014 SE Queensland project where 2019 shows construction pits)", by: "State of Queensland", licence: "CC BY 4.0" },
    { what: "Buildings, roads, parks, bridges, trees", from: "OpenStreetMap", by: "OpenStreetMap contributors", licence: "ODbL 1.0" },
    { what: "Flood extents Feb 2022, Jan 2011, Jan 1974", from: "Flood Awareness - Historic (Brisbane River and Creek)", by: "Brisbane City Council", licence: "CC BY 4.0" },
    { what: "Stormwater pipes, gullies, manholes, junctions and outlets", from: "Stormwater - Pipe / Gully / Manhole / Junction / End Structure - Existing", by: "Brisbane City Council", licence: "CC BY 4.0" },
    { what: "River level records, Feb 2022 and Jan 2011", from: "Gauge 143838A Brisbane R at Brisbane City, Water Course Level, via the Bureau of Meteorology's Water Data Online", by: "Queensland Bulk Water Supply Authority (trading as Seqwater)", licence: "CC BY 3.0 AU" },
    { what: "River level record, Jan 1974", from: "Port Office Brisbane River tide gauge 046006B, archived interval recordings", by: "Maritime Safety Queensland", licence: "CC BY 4.0" },
    { what: "Port Office benchmark level (PSM 10210)", from: "Queensland survey control register", by: "State of Queensland", licence: "CC BY 4.0" },
    { what: "Heritage and character sites (for building facades only)", from: "City Plan 2014 Heritage overlay (State and local heritage places), Commercial character building and Pre-1911 building overlays", by: "Brisbane City Council; State of Queensland", licence: "CC BY 4.0" },
    { what: "Backflow valve location", from: "Backflow device locations map (December 2020), location 5, Margaret Street", by: "Brisbane City Council", licence: "used for one location only" },
  ],
  madeUp: ["River bed below the water line (LiDAR does not see through water)", "Heights of buildings with no OSM height or levels tag",
    "Stormwater invert levels where Council records none (interpolated along the network, or minimum cover)", "Which outlets near Margaret Street have backflow valves"],
};
fs.writeFileSync(new URL("meta.json", OUT), JSON.stringify(meta, null, 1));
for (const f of ["grid.bin", "buildings.json", "features.json", "drains.json", "gauge.json", "meta.json"]) log(`${f}: ${(fs.statSync(new URL(f, OUT)).size / 1024).toFixed(0)} KB`);
log(`buildings: ${keep.length} (${Object.entries(src).map(([k, v]) => `${v} ${k}`).join(", ")}); ${bridges.length} bridge ways; ${trees.length} trees; ${roads.length} roads, ${crossings.length} crossings, ${walks.length} footpaths`);

// ---- Preview: kinds in survey colours, buildings shaded by height, the 2022 extent edge in magenta ----
const S2 = 2, w = NX * S2, h = NY * S2, rgb = Buffer.alloc(w * h * 3);
const COL = { 0: [236, 232, 214], 1: [120, 160, 196], 2: [200, 196, 186], 5: [150, 140, 128], 6: [190, 214, 160] };
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const c = ((y / S2) | 0) * NX + ((x / S2) | 0), p = (y * w + x) * 3;
  let col = COL[kind[c]];
  const shade = kind[c] === KIND.CHANNEL ? 1 : Math.max(0.55, Math.min(1.1, 0.8 + ground[c] / 60));
  col = col.map(v => Math.min(255, v * shade));
  const i = c % NX, j = (c / NX) | 0, f = floods[c] & 1;
  const edge = f && ((i > 0 && !(floods[c - 1] & 1)) || (i < NX - 1 && !(floods[c + 1] & 1)) || (j > 0 && !(floods[c - NX] & 1)) || (j < NY - 1 && !(floods[c + NX] & 1)));
  if (edge) col = [214, 18, 126];
  rgb[p] = col[0]; rgb[p + 1] = col[1]; rgb[p + 2] = col[2];
}
// Stormwater on top: pipes in ink (gully connections lighter), outlets magenta, valved outlets ink rings.
const dot = (x, y, r, col) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { if (dx * dx + dy * dy > r * r) continue; const X = Math.round(x * S2 / R) + dx, Y = Math.round(y * S2 / R) + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const p = (Y * w + X) * 3; rgb[p] = col[0]; rgb[p + 1] = col[1]; rgb[p + 2] = col[2]; } };
for (const p of drains.pipes) {
  const col = /GULLY/.test(p.type) ? [90, 120, 140] : [19, 36, 46];
  for (let i = 1; i < p.c.length; i++) { const [x0, y0] = p.c[i - 1], [x1, y1] = p.c[i], n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 1); for (let s = 0; s <= n; s++) dot(x0 + (x1 - x0) * s / n, y0 + (y1 - y0) * s / n, p.d >= 0.9 ? 1 : 0, col); }
}
for (const n of drains.nodes) if (n.type === NODE.OUTLET) { if (n.valve) dot(n.x, n.y, 5, [19, 36, 46]); dot(n.x, n.y, 3, [214, 18, 126]); }
fs.writeFileSync(new URL("preview.png", process.env.CBD_OUT ? OUT : RAW), png(w, h, rgb));
