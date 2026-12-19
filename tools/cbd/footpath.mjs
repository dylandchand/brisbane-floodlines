// What stands on the CBD's footpaths, for drawing only (src/world/footpath.js and streets.js; the model never sees
// it). Run after cbd:streets and cbd:roofs: npm run cbd:footpath. Writes public/data/cbd/footpath.json:
//
//   awnings    [height, x0, y0, x1, y1 (along the wall), outward nx, ny, depth] in local metres (x east, y south),
//              height above the ground. OSM maps few CBD awnings (86 covered footways), but the State's 2019 LiDAR
//              sees them: building-class returns 2.5–7 m over the footpath (streets.webp: footpath, behind the
//              kerb) outside any building outline, the gap of a square or so to the building (OSM outlines sit a
//              metre off) closed. They are laid along the drawn walls as straight strips (below). Built since 2019,
//              or taken down: not known.
//   stops      bus stops: [x, y, toward the road ux, uy, shelter 0/1], from OSM highway=bus_stop nodes, moved
//              1.5 m behind the kerb if mapped on the road; facing the nearest kerb.
//   ramps      kerb ramps: [x, y, toward the road ux, uy, tactile 0/1], from OSM kerb=lowered or flush nodes
//              (tactile_paving=no leaves the pad off), moved to 0.5 m behind the kerb.
//   furniture  [x, y, along the seat ux, uy, kind] (1 bench, 2 bin), from OSM amenity=bench and waste_basket; a bench
//              faces (uy, −ux) (by a road, the road; beside a path, the path; see "Benches and bins beside paths").
//   plaza, beds furniture for the Queen Street Mall, its pedestrian streets and the squares (see plazas.mjs); its
//              benches and bins go into `furniture` too.
//   signals, slines, names, psigns, mounts, bollards, rsigns, turns: traffic signals, street name signs, Council's parking signs and
//              bollards (see streetlife.mjs); needs features.json, and parking-signs.geojson (npm run cbd:fetch
//              signs) for the parking signs.
//
// Sources: State of Queensland LiDAR (CC BY 4.0), © OpenStreetMap contributors (ODbL 1.0), and Brisbane City
// Council's parking signs (CC BY 4.0).
import fs from "fs";
import sharp from "sharp";
import { ground2019, OUT, RAW, W1, H1 } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";
import { readOsm } from "./osm.mjs";
import { toLocal } from "./area.mjs";
import { streetLife } from "./streetlife.mjs";
import { plazas, treePits } from "./plazas.mjs";
import { bedAt } from "../../src/world/beds.js";

const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
if (st.info.width !== W1 || st.info.height !== H1) throw new Error("streets.webp is not the tile's 1 m grid");
const C = st.info.channels;
const kerbAt = p => st.data[p * C] / 255 * 16 - 4, footAt = p => st.data[p * C + 1] / 255 * 8 - 4;
const built = new Uint8Array(W1 * H1);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part) fillRings(b.rings, W1, H1, 1, (i, j) => { built[j * W1 + i] = 1; });

// ---- Awnings from the LiDAR ----
const roof = new Float32Array(fs.readFileSync(new URL("roofs-1m.bin", RAW)).buffer.slice(0)), ground = ground2019();
const onFoot = p => !built[p] && footAt(p) < 0 && kerbAt(p) >= 0.2;
const aw = new Uint8Array(W1 * H1), hAt = new Float32Array(W1 * H1).fill(NaN);
for (let p = 0; p < W1 * H1; p++) {
  const h = roof[p] - ground[p];
  if (onFoot(p) && h >= 2.5 && h <= 7) { aw[p] = 1; hAt[p] = h; }
}
// Close the gap to the building: a footpath square with an awning square on one side and a building on the other.
const gap = [];
for (let j = 1; j < H1 - 1; j++) for (let i = 1; i < W1 - 1; i++) {
  const p = j * W1 + i; if (aw[p] || !onFoot(p)) continue;
  for (const [a, b] of [[-1, 1], [-W1, W1]]) if ((aw[p + a] && built[p + b]) || (aw[p + b] && built[p + a])) { gap.push(p); break; }
}
for (const p of gap) aw[p] = 1;
// Awnings hang off walls in straight bands of even depth, so they are laid along the drawn walls (OSM outlines)
// rather than traced from the 1 m squares, which gave sawtooth edges that wandered off the shopfronts. Along each
// wall 3 m or longer, every metre: is there awning in front of it (a square within 1.5 m of the wall), and how
// deep does it run out (the contiguous squares along the outward normal, to 8 m)? Runs of 3 m or more with awning
// become one strip each, at the run's median depth (rounded to 0.1 m, at least 1.2 m, and stopping 0.6 m short of
// the kerb) and median height. Awnings on canopies standing free (covered walkways, a bus interchange) aren't on a
// wall, so they aren't drawn: the LiDAR doesn't show their posts, and a slab in the air read worse than none.
const B = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
const awAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 && aw[j * W1 + i] ? j * W1 + i : -1; };
const builtAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 && built[j * W1 + i]; };
const kerbAtXY = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? -9 : kerbAt(j * W1 + i); };
const med = v => { const w = [...v].sort((a, b) => a - b); return w[w.length >> 1]; };
const awnings = []; let area = 0, length = 0;
for (const b of B) {
  if (b.hidden || b.open || (b.mh || 0) > 2) continue;
  for (const r of b.rings) {
    const n = r.length / 2;
    for (let k = 0; k < n; k++) {
      const ax = r[2 * k], ay = r[2 * k + 1], bx = r[2 * ((k + 1) % n)], by = r[2 * ((k + 1) % n) + 1];
      const L = Math.hypot(bx - ax, by - ay); if (L < 3) continue;
      const tx = (bx - ax) / L, ty = (by - ay) / L;
      // The outward normal: the side whose point 0.7 m off the middle of the wall isn't inside a building.
      let nx = -ty, ny = tx;
      const mx = (ax + bx) / 2, my = (ay + by) / 2;
      if (builtAt(mx + nx * 0.7, my + ny * 0.7) && !builtAt(mx - nx * 0.7, my - ny * 0.7)) { nx = -nx; ny = -ny; }
      else if (builtAt(mx + nx * 0.7, my + ny * 0.7)) continue;      // a party wall
      const samples = [];                                             // per metre: [s, depth, height] or null
      for (let s = 0.5; s < L; s += 1) {
        const px = ax + tx * s, py = ay + ty * s;
        let first = -1, depth = 0, hs = [];
        for (let d = 0.5; d <= 8; d += 0.5) {
          const q = awAt(px + nx * d, py + ny * d);
          if (q < 0) { if (first >= 0) break; if (d >= 1.5) break; continue; }
          if (first < 0) first = d;
          depth = d + 0.5; if (hAt[q] === hAt[q]) hs.push(hAt[q]);
        }
        samples.push(first >= 0 && depth >= 1.2 ? [s, depth, hs.length ? med(hs) : NaN] : null);
      }
      // Runs of 3 or more metres, bridging one-metre gaps.
      for (let i = 0; i < samples.length;) {
        if (!samples[i]) { i++; continue; }
        let j = i; while (j + 1 < samples.length && (samples[j + 1] || (j + 2 < samples.length && samples[j + 2]))) j++;
        const run = samples.slice(i, j + 1).filter(Boolean);
        const s0 = Math.max(0, samples[i][0] - 0.5), s1 = Math.min(L, samples[j][0] + 0.5);
        i = j + 1;
        if (s1 - s0 < 3) continue;
        const hs = run.map(v => v[2]).filter(v => v === v); if (!hs.length) continue;
        let depth = Math.max(1.2, Math.round(med(run.map(v => v[1])) * 10) / 10);
        // Stop short of the kerb at both ends and the middle of the run.
        for (const s of [s0 + 0.5, (s0 + s1) / 2, s1 - 0.5]) {
          const wx = ax + tx * s, wy = ay + ty * s; let d = 0;
          while (d < depth && kerbAtXY(wx + nx * d, wy + ny * d) > 0.6) d += 0.1;
          depth = Math.min(depth, d);
        }
        if (depth < 1.2) continue;
        awnings.push([r1(med(hs)), r1(ax + tx * s0), r1(ay + ty * s0), r1(ax + tx * s1), r1(ay + ty * s1), r2(nx), r2(ny), r1(depth)]);
        area += (s1 - s0) * depth; length += s1 - s0;
      }
    }
  }
}

// ---- OSM street furniture ----
const osm = readOsm(new URL("osm.xml", RAW));
const kerbXY = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? NaN : kerbAt(j * W1 + i); };
// Unit vector toward the nearest kerb (down the kerb distance), from differences 2 m apart.
const toRoad = (x, y) => {
  const gx = kerbXY(x + 2, y) - kerbXY(x - 2, y), gy = kerbXY(x, y + 2) - kerbXY(x, y - 2), g = Math.hypot(gx, gy);
  return g > 0.3 ? [-gx / g, -gy / g] : null;
};
// Move a point along the kerb distance until it stands `to` m behind the kerb.
const settle = (x, y, to) => {
  for (let it = 0; it < 4; it++) { const u = toRoad(x, y); if (!u) return null; const d = kerbXY(x, y) - to; x += u[0] * d; y += u[1] * d; }
  return Math.abs(kerbXY(x, y) - to) < 0.5 ? [x, y] : null;
};
const inTile = (x, y) => x >= 1 && y >= 1 && x < W1 - 1 && y < H1 - 1;
// ---- Benches and bins beside paths ----
// OSM maps park benches where they stand, often a metre or two off a path's centreline, so taken as mapped many stood
// on the paving; and away from roads they all faced one way. A real bench stands at the path's edge, on the grass
// where there is grass, its back to the grass, so whoever sits on it looks out over the path. So a bench (or bin)
// within 6 m of a footpath or park path (not a road's footpath: those follow the kerb, below) goes to the path's edge,
// found on the land cover map (landcover.webp, lawn on its R channel; run cbd:landcover first): its front 0.3 m
// past the paving on the lawn side, or, with no lawn within 5 m either side, 0.45 m past the path's half width
// (OSM `width`, else by kind). It faces the path, or the way OSM's `direction` says where that is mapped (the way a
// sitter looks, degrees from north). It slides along the path, up to 6 m either way, out of a planted bed
// (beds.js, the rule the page draws them by), off a tree trunk, a building or the road, and clear of another
// bench. Placed by rule from OSM's points and the drawn paths, not surveyed.
const lcImg = await sharp(new URL("landcover.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const lawnXY = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? 2 : lcImg.data[(j * W1 + i) * lcImg.info.channels] / 255 * 4 - 2; };
const builtXY = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 || built[j * W1 + i]; };
const PATH = { footway: 1.2, path: 1.0, cycleway: 1.5, bridleway: 1.2, track: 1.5 };
const pathSegs = [], segGrid = new Map(), SG = 10;
for (const w of osm.ways.values()) {
  const t = w.tags, hw = t.highway;
  if (!(hw in PATH) || t.footway === "sidewalk" || t.footway === "crossing" || t.bridge || t.tunnel || t.area === "yes" || t.indoor === "yes") continue;
  const hwid = +t.width > 0 ? Math.min(+t.width, 8) / 2 : PATH[hw];
  const pts = w.nds.map(n => osm.nodes.get(n)).filter(Boolean).map(ll => toLocal(ll[0], ll[1]));
  for (let k = 1; k < pts.length; k++) {
    const [ax, ay] = pts[k - 1], [bx, by] = pts[k], L = Math.hypot(bx - ax, by - ay); if (L < 0.05) continue;
    const s = pathSegs.push({ ax, ay, bx, by, L, tx: (bx - ax) / L, ty: (by - ay) / L, hw: hwid }) - 1;
    for (let gy = Math.floor((Math.min(ay, by) - 6) / SG); gy <= Math.floor((Math.max(ay, by) + 6) / SG); gy++)
      for (let gx = Math.floor((Math.min(ax, bx) - 6) / SG); gx <= Math.floor((Math.max(ax, bx) + 6) / SG); gx++) {
        const key = gy * 1000 + gx; if (!segGrid.has(key)) segGrid.set(key, []); segGrid.get(key).push(s);
      }
  }
}
const nearestPath = (x, y) => {
  let best = null;
  for (const s of segGrid.get(Math.floor(y / SG) * 1000 + Math.floor(x / SG)) || []) {
    const g = pathSegs[s], t = Math.max(0, Math.min(g.L, (x - g.ax) * g.tx + (y - g.ay) * g.ty));
    const fx = g.ax + g.tx * t, fy = g.ay + g.ty * t, d = Math.hypot(x - fx, y - fy);
    if (!best || d < best.d) best = { d, fx, fy, g };
  }
  return best;
};
const surveyTrunks = (fs.existsSync(new URL("survey.json", OUT)) ? JSON.parse(fs.readFileSync(new URL("survey.json", OUT))).trees : [])
  .map(t => [t[7] ?? t[0], t[8] ?? t[1]]).concat(JSON.parse(fs.readFileSync(new URL("features.json", OUT))).trees.map(([x, y]) => [x, y]));
const trunkGrid = new Map();
for (const [x, y] of surveyTrunks) { const key = Math.floor(y / SG) * 1000 + Math.floor(x / SG); if (!trunkGrid.has(key)) trunkGrid.set(key, []); trunkGrid.get(key).push([x, y]); }
const nearTrunk = (x, y, r) => {
  for (let gy = Math.floor((y - r) / SG); gy <= Math.floor((y + r) / SG); gy++) for (let gx = Math.floor((x - r) / SG); gx <= Math.floor((x + r) / SG); gx++)
    for (const [tx, ty] of trunkGrid.get(gy * 1000 + gx) || []) if (Math.hypot(tx - x, ty - y) < r) return true;
  return false;
};
const seats = [], benchStats = { kept: 0, moved: 0, lawn: 0, paving: 0, slid: 0, direction: 0, binsMoved: 0 };
// Where a bench (or bin) whose foot on the path is (fx, fy), on side (nx, ny), would stand; null where it can't.
const besidePath = (fx, fy, nx, ny, hw, bench) => {
  let edge = -1;
  for (let k = 0; k <= 5; k += 0.25) if (lawnXY(fx + nx * k, fy + ny * k) < 0) { edge = k; break; }
  const onLawn = edge >= 0, out = onLawn ? edge + (bench ? 0.55 : 0.35) : hw + (bench ? 0.45 : 0.3);
  const x = fx + nx * out, y = fy + ny * out, along = [-ny, nx];
  // The whole footprint: off buildings, roads and trunks; benches out of planted beds and clear of each other.
  for (const e of bench ? [-0.9, 0, 0.9] : [0]) {
    const px = x + along[0] * e, py = y + along[1] * e;
    if (builtXY(px, py) || !(kerbXY(px, py) > 0.5)) return null;
    if (bench && onLawn && bedAt(px - W1 / 2, py - H1 / 2) && lawnXY(px, py) > -1.6) return null;
  }
  if (nearTrunk(x, y, bench ? 1.1 : 0.6)) return null;
  if (bench && seats.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < 2.2)) return null;
  return { x, y, onLawn };
};
const placeOffPath = (x, y, t, bench) => {
  if (kerbXY(x, y) < 4) return null;                                       // a road's footpath: the kerb rule
  const p = nearestPath(x, y); if (!p || p.d > 6) return null;
  const g = p.g, cross = g.tx * (y - p.fy) - g.ty * (x - p.fx);
  // The side it was mapped on; from the middle of the path, the side with lawn nearer.
  let sides = [cross >= 0 ? 1 : -1];
  if (p.d < 0.4) {
    const lawnIn = s => { for (let k = 0; k <= 5; k += 0.25) if (lawnXY(p.fx - g.ty * s * k, p.fy + g.tx * s * k) < 0) return k; return 9; };
    sides = lawnIn(1) <= lawnIn(-1) ? [1, -1] : [-1, 1];
  } else sides.push(-sides[0]);
  for (const s of sides) {
    const nx = -g.ty * s, ny = g.tx * s;
    for (const slide of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
      const fx = p.fx + g.tx * slide, fy = p.fy + g.ty * slide;
      const at = besidePath(fx, fy, nx, ny, g.hw, bench); if (!at) continue;
      // Already standing clear of the paving, a little further out: leave it where it was mapped.
      if (slide === 0 && s === sides[0] && p.d > Math.hypot(at.x - p.fx, at.y - p.fy) && p.d < 3.5 && lawnXY(x, y) < -0.2 && !builtXY(x, y))
        { benchStats.kept++; return { x, y, fx: -nx, fy: -ny }; }
      if (slide) benchStats.slid++;
      benchStats[at.onLawn ? "lawn" : "paving"]++;
      return { x: at.x, y: at.y, fx: -nx, fy: -ny };
    }
  }
  return null;
};
const stops = [], ramps = [], furniture = [];
for (const [id, t] of osm.nodeTags) {
  const ll = osm.nodes.get(id); if (!ll) continue;
  let [x, y] = toLocal(ll[0], ll[1]); if (!inTile(x, y)) continue;
  if (t.highway === "bus_stop") {
    if (kerbXY(x, y) < 0.8 || kerbXY(x, y) > 6) { const q = settle(x, y, 1.5); if (!q) continue; [x, y] = q; }
    const u = toRoad(x, y); if (!u) continue;
    stops.push([r1(x), r1(y), r2(u[0]), r2(u[1]), t.shelter === "yes" ? 1 : 0]);
  } else if ((t.kerb === "lowered" || t.kerb === "flush") && Math.abs(kerbXY(x, y)) < 3) {
    const q = settle(x, y, 0.5); if (!q) continue; const u = toRoad(...q); if (!u) continue;
    ramps.push([r1(q[0]), r1(q[1]), r2(u[0]), r2(u[1]), t.tactile_paving === "no" ? 0 : 1]);
  } else if (t.amenity === "bench" || t.amenity === "waste_basket") {
    const i = Math.floor(x), j = Math.floor(y); if (built[j * W1 + i] || kerbXY(x, y) < 0.3) continue;
    const bench = t.amenity === "bench", off = placeOffPath(x, y, t, bench);
    // Which way the sitter looks (fx, fy): at the path, else at the road (the kerb rule), else as OSM says.
    let fx, fy;
    if (off) { if (bench && Math.hypot(off.x - x, off.y - y) > 0.3) benchStats.moved++; if (!bench && Math.hypot(off.x - x, off.y - y) > 0.3) benchStats.binsMoved++; [x, y, fx, fy] = [off.x, off.y, off.fx, off.fy]; }
    else {
      const u = kerbXY(x, y) < 12 ? toRoad(x, y) : null; [fx, fy] = u || [0, -1];
      // Out on a lawn, further from a path: facing the nearest path within 25 m.
      if (!u && lawnXY(x, y) < 0) {
        let best = null;
        for (let gy = Math.floor((y - 25) / SG); gy <= Math.floor((y + 25) / SG); gy++) for (let gx = Math.floor((x - 25) / SG); gx <= Math.floor((x + 25) / SG); gx++)
          for (const s of segGrid.get(gy * 1000 + gx) || []) {
            const g = pathSegs[s], q = Math.max(0, Math.min(g.L, (x - g.ax) * g.tx + (y - g.ay) * g.ty)), px = g.ax + g.tx * q, py = g.ay + g.ty * q, d = Math.hypot(px - x, py - y);
            if (d < 25 && (!best || d < best.d)) best = { d, px, py };
          }
        if (best && best.d > 0.1) { fx = (best.px - x) / best.d; fy = (best.py - y) / best.d; }
      }
    }
    const dir = parseFloat(t.direction);
    if (bench && Number.isFinite(dir)) { fx = Math.sin(dir * Math.PI / 180); fy = -Math.cos(dir * Math.PI / 180); benchStats.direction++; }
    if (bench) seats.push([x, y]);
    furniture.push([r1(x), r1(y), r2(-fy), r2(fx), bench ? 1 : 2]);
  }
}

const life = streetLife({ osm, features: JSON.parse(fs.readFileSync(new URL("features.json", OUT))), signsPath: new URL("parking-signs.geojson", RAW),
  kerbXY, toRoad, settle, built, inTile });
const surveyTrees = fs.existsSync(new URL("survey.json", OUT)) ? JSON.parse(fs.readFileSync(new URL("survey.json", OUT))).trees : [];
const { plaza, beds } = plazas({ osm, built, W1, H1, kerbXY, inTile, furniture, stops, signals: life.signals, trees: surveyTrees, awnings });
// Tree pits (plazas.mjs): grates and raised beds where a trunk stands in paving, by the place it stands in (the land
// cover map, so run cbd:landcover first).
const lc = await sharp(new URL("landcover.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const cover = { r: new Uint8Array(W1 * H1), g: new Uint8Array(W1 * H1) };
for (let q = 0; q < W1 * H1; q++) { cover.r[q] = lc.data[q * lc.info.channels]; cover.g[q] = lc.data[q * lc.info.channels + 1]; }
const gridBin = fs.readFileSync(new URL("grid.bin", OUT)), GX = W1 / 5, GY = H1 / 5, water = new Uint8Array(W1 * H1);
for (let q = 0; q < W1 * H1; q++) water[q] = gridBin[GX * GY * 2 + Math.floor(Math.floor(q / W1) / 5) * GX + Math.floor((q % W1) / 5)] === 1 ? 1 : 0;
const grates = treePits({ trees: surveyTrees, osmTrees: JSON.parse(fs.readFileSync(new URL("features.json", OUT))).trees, cover, W1, H1, built, kerbXY, toRoad, water, inTile });
fs.writeFileSync(new URL("footpath.json", OUT), JSON.stringify({
  sources: "State of Queensland LiDAR, Brisbane 2019 (CC BY 4.0); © OpenStreetMap contributors (ODbL 1.0); parking signs © Brisbane City Council (CC BY 4.0)",
  awnings, stops, ramps, furniture, ...life, plaza, beds, grates,
}));
const hs = awnings.map(a => a[0]).sort((a, b) => a - b);
console.log(`awnings: ${awnings.length} strips, ${(length / 1e3).toFixed(1)} km of wall, ${(area / 1e4).toFixed(1)} ha, height median ${hs[hs.length >> 1]} m, depth median ${med(awnings.map(a => a[7]))} m (squares seen ${aw.reduce((a, v) => a + v, 0)} m², gaps closed ${gap.length} m²)`);
console.log(`benches beside paths: ${benchStats.moved} moved to a path's edge (${benchStats.lawn} on the lawn, ${benchStats.paving} past the paving, ${benchStats.slid} slid along it), ${benchStats.kept} already clear, ${benchStats.direction} facing as OSM's direction says; bins moved ${benchStats.binsMoved}`);
console.log(`bus stops ${stops.length} (${stops.filter(s => s[4]).length} with shelters), kerb ramps ${ramps.length} (${ramps.filter(r => r[4]).length} with tactile pads), benches ${furniture.filter(f => f[4] === 1).length}, bins ${furniture.filter(f => f[4] === 2).length}`);
console.log(`footpath.json: ${(fs.statSync(new URL("footpath.json", OUT)).size / 1024).toFixed(0)} KB`);
