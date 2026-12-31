// Real building heights from the State's 2019 Brisbane LiDAR point cloud (see lidar.mjs). Run after cbd:build:
// npm run cbd:roofs.
//
// 1. Every point classed as building is kept as the highest per 1 m square of the tile: a roof surface, cached in
//    data-raw/cbd/roofs-1m.bin.
// 2. Each outline and part in buildings.json gets the roof heights inside its footprint (see `measure`), and
//    its height is replaced where the LiDAR covers enough of it; the OSM height is kept as osmH / osmSrc, so the
//    script can run again. Buildings finished after mid-2019, or under construction then, have few roof points
//    and keep their OSM height.
// Heights are scenery: the model's walls stand 10 m above the ground whatever the height, so nothing re-records.
import fs from "fs";
import { surface, OUT, W1, H1, CLASS } from "./lidar.mjs";

const roof = await surface([CLASS.BUILDING], "roofs-1m.bin", "building");
let have = 0; for (const z of roof) if (z === z) have++;
console.log(`roof surface: ${(have / 1e4).toFixed(1)} ha of 1 m squares with building points`);

// ---- Each building's roof ----
// The roof heights (m above the building's base) of the 1 m squares inside a footprint that hold building points,
// and the share of its squares that do.
import { fillRings, pointInRings, traceSquares } from "./raster.mjs";
import { foldDoubles, trueHeights } from "./doubles.mjs";
const q = (s, p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
function measure(b) {
  const v = []; let n = 0, skip = partMask(b);
  fillRings(b.rings, W1, H1, 1, (x, y) => { if (skip?.has(y * W1 + x)) return; n++; const z = roof[y * W1 + x]; if (z === z) v.push(z - b.base); });
  v.sort((a, c) => a - c);
  return { n, cover: n ? v.length / n : 0, v };
}

const PATH = new URL("buildings.json", OUT);
const list = JSON.parse(fs.readFileSync(PATH));
// An outline drawn with its OSM parts standing on it (build.mjs withParts) takes its height from the roof outside
// them: its podium or hall, not the tower a part already draws. The squares its parts cover, by outline.
const masks = new Map();
function partMask(b) {
  if (!b.withParts) return null;
  if (masks.has(b)) return masks.get(b);
  const set = new Set(), cen = r => { let x = 0, y = 0; for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; } return [x / (r.length / 2), y / (r.length / 2)]; };
  for (const p of list) if (p.part && p.of == null && pointInRings(...cen(p.rings[0]), b.rings)) fillRings(p.rings, W1, H1, 1, (x, y) => set.add(y * W1 + x));
  masks.set(b, set);
  return set;
}
for (const b of list) if (b.osmH === undefined) { b.osmH = b.h; b.osmSrc = b.src; }   // the OSM figure, kept for reruns
const all = list.map(b => ({ b, m: measure(b) }));

// Which statistic matches the heights OSM tags explicitly (the best-mapped, mostly towers)?
if (process.argv.includes("--compare")) {
  const tagged = all.filter(({ b, m }) => b.osmSrc === "osm-height" && m.cover > 0.6 && !b.hidden);
  for (const p of [0.5, 0.75, 0.9, 0.95, 0.99]) {
    const err = tagged.map(({ b, m }) => q(m.v, p) - b.osmH).sort((a, c) => a - c);
    const abs = err.map(Math.abs).sort((a, c) => a - c);
    console.log(`p${p * 100}: ${tagged.length} tagged, median ${q(err, 0.5).toFixed(1)} m, |err| median ${q(abs, 0.5).toFixed(1)} m, p90 ${q(abs, 0.9).toFixed(1)} m`);
  }
  const lv = all.filter(({ b, m }) => b.osmSrc === "osm-levels" && m.cover > 0.6 && !b.hidden);
  const e2 = lv.map(({ b, m }) => q(m.v, 0.9) - b.osmH).sort((a, c) => a - c);
  console.log(`levels × 3.5 m against p90: ${lv.length}, median ${q(e2, 0.5).toFixed(1)} m, middle half ${q(e2, 0.25).toFixed(1)} to ${q(e2, 0.75).toFixed(1)}`);
  const gs = all.filter(({ b, m }) => b.osmSrc === "guess" && m.cover > 0.6 && !b.hidden);
  const e3 = gs.map(({ b, m }) => q(m.v, 0.9) - b.osmH).sort((a, c) => a - c);
  console.log(`guesses against p90: ${gs.length}, median ${q(e3, 0.5).toFixed(1)} m, middle half ${q(e3, 0.25).toFixed(1)} to ${q(e3, 0.75).toFixed(1)}`);
  const cov = all.filter(({ b }) => !b.hidden).map(({ m }) => m.cover).sort((a, c) => a - c);
  console.log(`cover: p10 ${q(cov, 0.1).toFixed(2)}, p25 ${q(cov, 0.25).toFixed(2)}, median ${q(cov, 0.5).toFixed(2)}; under 0.3: ${cov.filter(c => c < 0.3).length} of ${cov.length}`);
  const bi = all.filter(({ b, m }) => !b.part && !b.hidden && m.cover > 0.6 && q(m.v, 0.9) - q(m.v, 0.25) > 15);
  console.log(`outlines (no parts) whose top tenth stands 15 m over their lower quarter: ${bi.length}`);
  for (const { b, m } of bi.slice(0, 12)) console.log(`  ${b.name || b.id}: p25 ${q(m.v, 0.25).toFixed(0)}, p50 ${q(m.v, 0.5).toFixed(0)}, p90 ${q(m.v, 0.9).toFixed(0)}, OSM ${b.osmH} (${b.osmSrc})`);
  const bad = all.filter(({ b, m }) => b.osmSrc === "osm-height" && m.cover > 0.6 && !b.hidden && Math.abs(q(m.v, 0.9) - b.osmH) > 10);
  for (const { b, m } of bad.slice(0, 12)) console.log(`  differs: ${b.name || b.id} OSM ${b.osmH} m, LiDAR p90 ${q(m.v, 0.9).toFixed(1)} m, cover ${m.cover.toFixed(2)}`);
}

// ---- Heights and tiers ----
// The roof surface is median-filtered over 3 × 3 squares first (masts, rails and stray points). A building takes the
// 90th percentile of its squares, which matches OSM's explicit height tags (median −0.3 m over 194 of them). Where its
// squares split into storeys of their own (a tower on a podium), it is split: Otsu's threshold on the heights, kept
// when both sides hold 120 m² and 10% of the roof and their means differ by 9 m, then tried again on each side (up to
// four tiers). The outline keeps the lowest tier; each higher tier is traced from the squares at or above its
// threshold and added as a part standing on the tier below (`mh`), tagged `tier` and `of` (its outline's index).
const MIN_COVER = 0.5, SPLIT_M = 9, MIN_M2 = 120;
const sm = new Float32Array(W1 * H1).fill(NaN);
{
  const w = [];
  for (let y = 1; y < H1 - 1; y++) for (let x = 1; x < W1 - 1; x++) {
    const c = y * W1 + x; if (roof[c] !== roof[c]) continue;
    w.length = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const z = roof[c + j * W1 + i]; if (z === z) w.push(z); }
    w.sort((a, b) => a - b); sm[c] = w[w.length >> 1];
  }
}
function squares(b) {
  const s = [], skip = partMask(b);
  fillRings(b.rings.slice(0, b.n || 1), W1, H1, 1, (x, y) => { if (skip?.has(y * W1 + x)) return; const z = sm[y * W1 + x]; if (z === z) s.push([x, y, z - b.base]); });
  return s;
}
function otsu(v) {            // v sorted; the split index maximising the between-class variance
  let best = -1, at = -1, sum = 0; const tot = v.reduce((a, c) => a + c, 0);
  for (let i = 0; i < v.length - 1; i++) {
    sum += v[i];
    if (v[i + 1] === v[i]) continue;
    const n0 = i + 1, n1 = v.length - n0, m0 = sum / n0, m1 = (tot - sum) / n1, g = n0 * n1 * (m1 - m0) ** 2;
    if (g > best) { best = g; at = i + 1; }
  }
  return at;
}
function tiersOf(v, total, depth = 0) {   // → thresholds (heights where a tier starts), sorted
  if (depth > 1 || v.length < 2 * MIN_M2) return [];
  const at = otsu(v); if (at < 0) return [];
  const lo = v.slice(0, at), hi = v.slice(at), mean = a => a.reduce((s, c) => s + c, 0) / a.length;
  if (lo.length < Math.max(MIN_M2, 0.1 * total) || hi.length < Math.max(MIN_M2, 0.1 * total) || mean(hi) - mean(lo) < SPLIT_M) return [];
  return [...tiersOf(lo, total, depth + 1), v[at], ...tiersOf(hi, total, depth + 1)];
}

const trace = cells => traceSquares(cells, W1, 1.2, 40);

const kept = list.filter(b => !b.tier);                    // drop tiers from an earlier run
const report = { lidar: 0, kept: 0, later: [], tiered: 0, tiers: 0 };
const added = [];
kept.forEach((b, k) => {
  delete b.top;
  const s = squares(b), m = measure(b);
  // Set by hand in build.mjs (KNOWN: finished after the flight, so the 2019 roof is a building site).
  if (b.osmSrc === "known" || b.osmSrc === "estimate") { b.h = b.osmH; b.src = b.osmSrc; report.kept++; return; }
  if (m.cover < MIN_COVER || s.length < 4) { b.h = b.osmH; b.src = b.osmSrc; report.kept++; return; }
  // An outline drawn with its parts: the median of the roof outside them, so a tower part's edge, a metre or two
  // off in OSM, doesn't lift its podium; and its OSM height is the tower's, so it can't say "built since".
  const v = s.map(c => c[2]).sort((a, c) => a - c), top = q(v, b.withParts ? 0.5 : 0.9);
  // A tower whose OSM height stands 25 m and two thirds again over its 2019 roof was still going up then (flown
  // Jun–Aug 2019: The One, Macrossan Residences, Upper House). Smaller gaps are OSM's error (QUT's E, B and H
  // Blocks are tagged 32–35 m on 6–7 storeys; the LiDAR's 17–21 m fits the storeys).
  if (!b.withParts && b.osmSrc !== "guess" && b.osmH - top > 25 && b.osmH > 1.65 * top) { b.h = b.osmH; b.src = b.osmSrc; report.later.push(`${b.name || "unnamed"} (OSM ${b.osmH} m, 2019 roof ${top.toFixed(0)} m)`); return; }
  report.lidar++; b.src = "lidar";
  const cuts = b.part || b.hidden || b.open || b.withParts ? [] : tiersOf(v, s.length);
  if (!cuts.length) { b.h = Math.max(2.5, Math.round(top * 10) / 10); return; }
  const edges = [-Infinity, ...cuts, Infinity];
  const hs = edges.slice(0, -1).map((e, i) => { const t = v.filter(z => z >= e && z < edges[i + 1]); return Math.round(q(t, 0.9) * 10) / 10; });
  b.h = Math.max(2.5, hs[0]); b.top = hs[hs.length - 1];
  let below = b.h, made = 0;
  for (let i = 1; i < hs.length; i++) {
    const rings = trace(s.filter(c => c[2] >= cuts[i - 1]));
    if (!rings.length || hs[i] - below < 3) continue;
    const p = { h: hs[i], mh: below, base: b.base, src: "lidar", rings, part: 1, tier: i, of: k };
    if (rings.length > 1) p.n = rings.length;
    if (i === hs.length - 1 && b.name) p.name = b.name;
    added.push(p); below = hs[i]; made++;
  }
  if (made) { report.tiered++; report.tiers += made; } else { b.h = Math.max(2.5, Math.round(top * 10) / 10); delete b.top; }
});
// OSM parts on an outline drawn with them (withParts) start at its roof, where they lie within it, so their walls
// don't stand inside the podium's and flicker where the two share a face.
let stood = 0;
kept.forEach(b => {
  if (!b.withParts) return;
  const inside = new Set(); fillRings(b.rings, W1, H1, 1, (x, y) => inside.add(y * W1 + x));
  const cen = r => { let x = 0, y = 0; for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; } return [x / (r.length / 2), y / (r.length / 2)]; };
  for (const p of kept) {
    if (!p.part || p.of != null || !pointInRings(...cen(p.rings[0]), b.rings)) continue;
    let n = 0, a = 0; fillRings(p.rings, W1, H1, 1, (x, y) => { n++; if (inside.has(y * W1 + x)) a++; });
    const floor = Math.round((b.base + b.h - p.base) * 10) / 10;
    if (n && a / n >= 0.95 && floor > (p.mh || 0) && floor < p.h - 3) { p.mh = floor; stood++; }
  }
});
console.log(`${stood} OSM parts stand on the roof of the outline drawn with them`);
const out = [...kept, ...added];
console.log(`${(await trueHeights(out)).length} heights taken again: read off a tower, or a roof, over them`);
console.log(`${foldDoubles(out).hide.length} tiers left out: a building mapped in their place is drawn instead`);
const hsum = out.filter(b => !b.part && !b.hidden && b.src === "lidar");
console.log(`LiDAR heights: ${report.lidar} of ${kept.length}; ${report.kept} kept their OSM height (under ${MIN_COVER * 100}% roof cover: newer or missed);`);
console.log(`  ${report.later.length} kept a taller OSM height (built after the flight?): ${report.later.join("; ")}`);
console.log(`  ${report.tiered} towers split into tiers (${report.tiers} upper tiers); tallest roof ${Math.max(...out.map(b => b.h)).toFixed(1)} m`);
if (!process.argv.includes("--dry")) { fs.writeFileSync(PATH, JSON.stringify(out)); console.log(`wrote buildings.json (${(fs.statSync(PATH).size / 1024).toFixed(0)} KB)`); }
