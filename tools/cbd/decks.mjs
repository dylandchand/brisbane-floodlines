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
// passes over another, the lower one's squares read the upper deck. Heights are in cm AHD.
import fs from "fs";
import { surface, dem, OUT, W1, H1 } from "./lidar.mjs";
import { densify } from "../../src/world/deckline.js";

const features = JSON.parse(fs.readFileSync(new URL("features.json", OUT)));
const deck = await surface([17], "decks-low-1m.bin", "bridge deck", true);
const z19 = dem(2019), z14 = dem(2014);

const pct = (v, q) => { v.sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(v.length * q))]; };
const tally = { deck: 0, ground: 0, none: 0, dropped: 0 };
const ways = features.bridges.map(b => {
  const { xs, ys } = densify(b.pts), r = Math.max(1.5, b.w / 2 - 0.5), z = [];
  for (let k = 0; k < xs.length; k++) {
    const d = [], g = [];
    let n = 0;
    for (let y = Math.floor(ys[k] - r); y <= ys[k] + r; y++) for (let x = Math.floor(xs[k] - r); x <= xs[k] + r; x++) {
      if (x < 0 || y < 0 || x >= W1 || y >= H1 || (x + 0.5 - xs[k]) ** 2 + (y + 0.5 - ys[k]) ** 2 > r * r) continue;
      n++;
      const p = y * W1 + x;
      if (deck[p] === deck[p]) d.push(deck[p]);
      if (z19[p] > z14[p] + 2) g.push(z19[p]);
    }
    if (n && d.length >= n / 3) { z.push(pct(d, 0.4)); tally.deck++; }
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
const measured = ways.filter(Boolean).length;
fs.writeFileSync(new URL("decks.json", OUT), JSON.stringify({
  about: "Bridge deck heights, cm AHD, per point of each features.json bridge way cut into 5 m steps (src/world/deckline.js); null where not measured. From the Queensland LiDAR Data - Brisbane 2019 Project point cloud, State of Queensland, CC BY 4.0.",
  ways }));
console.log(`decks: ${measured} of ${ways.length} bridge ways measured; points from the deck class ${tally.deck}, from 2019 ground ${tally.ground}, none ${tally.none}; ${tally.dropped} dropped as off their neighbours`);
console.log(`wrote decks.json (${(fs.statSync(new URL("decks.json", OUT)).size / 1024).toFixed(0)} KB)`);
