// Measured heights for the CBD's bridge decks, from the 2019 LiDAR point cloud. Run: npm run cbd:decks
// (after cbd:build; needs the point cloud in data-raw/cbd/lidar/, see lidar.mjs). Writes public/data/cbd/decks.json.
//
// OSM gives a bridge's line, not its height, and src/world/bridges.js used to guess it (free ends on the ground,
// rising at up to 8% to clear the ground by 6.5 m). Where the ground under a deck is itself high, or a deck runs
// along a hillside, the guess left decks floating metres over the roads they join. Here each way of
// features.json's bridges is cut into steps of 5 m (deckline.js, as bridges.js cuts it) and at each point the deck
// is read off the point cloud within the deck's width (less half a metre, at least 1.5 m out):
//   - the bridge-deck class (ASPRS 17), the 40th percentile of the lowest return per 1 m square, where a third of
//     the squares have one (the class also holds what stands on and over the deck: vehicles, railings, the Story
//     Bridge's trusses, Kurilpa's masts and cables; the highest return read 58 m on a Story Bridge footway);
//   - else, where the 2019 survey kept the deck in its ground class (2019 ground over 2 m above 2014's: Turbot
//     Street's viaduct, the Riverside Expressway), the 2019 ground the same way;
//   - else nothing (null): bridges.js keeps its rule there (built since 2019, such as the Kangaroo Point and
//     Neville Bonner bridges, or a deck the survey missed).
// A height more than 1.2 m off the median of the measured ones within 20 m either side is dropped: where one deck
// passes over another, the lower one's squares read the upper deck. So is any point under a bridge of a higher layer
// (within its half width + 1 m): Creek Street's piece under the Turbot Street viaduct read the viaduct, 6 m up.
// Over a bridge of a lower layer that crosses it (at 30° or more, within its half width + 1 m), a narrow deck's
// squares hold the lower deck beside it (Kurilpa Bridge read the Riverside Expressway, 6.5 m down), so there the
// 90th percentile is taken instead of the 40th.
// A sidewalk drawn as its own bridge way (OSM footway=sidewalk, `sw` in features.json) takes the height of the road
// bridge beside it (the same layer if one lies within 15 m, else any within 12 m): OSM's sidewalk lines stray off
// the deck, and along Turbot Street's they read the lower bridges beside the viaduct. Heights are in cm AHD.
import fs from "fs";
import { surface, dem, OUT, W1, H1 } from "./lidar.mjs";
import { densify } from "../../src/world/deckline.js";

const features = JSON.parse(fs.readFileSync(new URL("features.json", OUT)));
const deck = await surface([17], "decks-low-1m.bin", "bridge deck", true);
const z19 = dem(2019), z14 = dem(2014);

const pct = (v, q) => { v.sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(v.length * q))]; };
const tally = { deck: 0, ground: 0, none: 0, dropped: 0 };
const segDist = (pts, x, y) => {
  let d = Infinity;
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], ay = pts[k + 1], dx = pts[k + 2] - ax, dy = pts[k + 3] - ay, L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    d = Math.min(d, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return d;
};
const under = (b, x, y) => features.bridges.some(o => o !== b && o.layer > b.layer && segDist(o.pts, x, y) < o.w / 2 + 1);
// The unit direction of the segment of pts nearest (x, y).
const dirNear = (pts, x, y) => {
  let best = Infinity, dir = [1, 0];
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], ay = pts[k + 1], dx = pts[k + 2] - ax, dy = pts[k + 3] - ay, L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d < best) { best = d; const L = Math.sqrt(L2); dir = [dx / L, dy / L]; }
  }
  return dir;
};
const over = (b, x, y) => {
  const [bx, by] = dirNear(b.pts, x, y);
  return features.bridges.some(o => {
    if (o === b || o.layer >= b.layer || segDist(o.pts, x, y) >= o.w / 2 + 1) return false;
    const [ox, oy] = dirNear(o.pts, x, y);
    return Math.abs(bx * ox + by * oy) < 0.87;
  });
};
tally.over = 0;
tally.under = 0;
const ways = features.bridges.map(b => {
  const { xs, ys } = densify(b.pts), r = Math.max(1.5, b.w / 2 - 0.5), z = [];
  for (let k = 0; k < xs.length; k++) {
    if (under(b, xs[k], ys[k])) { z.push(null); tally.under++; continue; }
    const q = over(b, xs[k], ys[k]) ? (tally.over++, 0.9) : 0.4;
    const d = [], g = [];
    let n = 0;
    for (let y = Math.floor(ys[k] - r); y <= ys[k] + r; y++) for (let x = Math.floor(xs[k] - r); x <= xs[k] + r; x++) {
      if (x < 0 || y < 0 || x >= W1 || y >= H1 || (x + 0.5 - xs[k]) ** 2 + (y + 0.5 - ys[k]) ** 2 > r * r) continue;
      n++;
      const p = y * W1 + x;
      if (deck[p] === deck[p]) d.push(deck[p]);
      if (z19[p] > z14[p] + 2) g.push(z19[p]);
    }
    if (n && d.length >= n / 3) { z.push(pct(d, q)); tally.deck++; }
    else if (n && g.length >= n / 3) { z.push(pct(g, 0.4)); tally.ground++; }
    else { z.push(null); tally.none++; }
  }
  // Drop heights that don't agree with their neighbours (another deck above, a tower's edge).
  const { s } = densify(b.pts), keep = z.map((v, k) => {
    if (v == null) return null;
    const near = [];
    for (let q = 0; q < z.length; q++) if (z[q] != null && Math.abs(s[q] - s[k]) <= 20) near.push(z[q]);
    if (near.length >= 3 && Math.abs(v - pct(near, 0.5)) > 1.2) { tally.dropped++; return null; }
    return Math.round(v * 100);
  });
  return keep.some(v => v != null) ? keep : null;
});
// Sidewalks take their road bridge's height, point by point (where that bridge was measured nearby).
const lines = features.bridges.map((b, i) => ({ b, i, ...densify(b.pts) }));
tally.sidewalk = 0;
lines.forEach(({ b, i, xs, ys }) => {
  if (!b.sw) return;
  const roads = lines.filter(o => o.b.kind === "road" && ways[o.i]);
  ways[i] = xs.map((x, k) => {
    let best = null, bd = Infinity;
    for (const same of [true, false]) {
      for (const o of roads) {
        if (same !== (o.b.layer === b.layer)) continue;
        for (let q = 0; q < o.xs.length; q++) {
          const v = ways[o.i][q], d = Math.hypot(o.xs[q] - x, o.ys[q] - ys[k]);
          if (v != null && d < bd && d < (same ? 15 : 12)) { bd = d; best = v; }
        }
      }
      if (best != null) break;
    }
    if (best != null) tally.sidewalk++;
    return best ?? (ways[i] ? ways[i][k] : null);
  });
  if (!ways[i].some(v => v != null)) ways[i] = null;
});
const measured = ways.filter(Boolean).length;
fs.writeFileSync(new URL("decks.json", OUT), JSON.stringify({
  about: "Bridge deck heights, cm AHD, per point of each features.json bridge way cut into 5 m steps (src/world/deckline.js); null where not measured. From the Queensland LiDAR Data - Brisbane 2019 Project point cloud, State of Queensland, CC BY 4.0.",
  ways }));
console.log(`decks: ${measured} of ${ways.length} bridge ways measured; points from the deck class ${tally.deck}, from 2019 ground ${tally.ground}, none ${tally.none}; ${tally.under} under a higher deck, ${tally.over} over a lower one; ${tally.dropped} dropped as off their neighbours; ${tally.sidewalk} sidewalk points from their road`);
console.log(`wrote decks.json (${(fs.statSync(new URL("decks.json", OUT)).size / 1024).toFixed(0)} KB)`);
