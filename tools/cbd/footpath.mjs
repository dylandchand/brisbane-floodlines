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
//   furniture  [x, y, along the kerb ux, uy, kind] (1 bench, 2 bin), from OSM amenity=bench and waste_basket.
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
    const u = kerbXY(x, y) < 12 ? toRoad(x, y) : null;
    furniture.push([r1(x), r1(y), r2(u ? -u[1] : 1), r2(u ? u[0] : 0), t.amenity === "bench" ? 1 : 2]);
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
console.log(`bus stops ${stops.length} (${stops.filter(s => s[4]).length} with shelters), kerb ramps ${ramps.length} (${ramps.filter(r => r[4]).length} with tactile pads), benches ${furniture.filter(f => f[4] === 1).length}, bins ${furniture.filter(f => f[4] === 2).length}`);
console.log(`footpath.json: ${(fs.statSync(new URL("footpath.json", OUT)).size / 1024).toFixed(0)} KB`);
