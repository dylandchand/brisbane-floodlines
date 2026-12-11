// Real building heights from the State's 2019 Brisbane LiDAR point cloud (classified LAZ, GDA94 / MGA 56, AHD),
// ordered free from ELVIS (elevation.fsdf.org.au) and unpacked into data-raw/cbd/lidar/ (the 9 one-kilometre tiles
// E 501–503 km, N 6960–6962 km). Run after cbd:build: npm run cbd:roofs.
//
// 1. Every point classed as building (ASPRS class 6) is moved from GDA94 to GDA2020 (the ICSM seven-parameter
//    transformation, about 1.5 m here) and kept as the highest per 1 m square of the tile: a roof surface,
//    cached in data-raw/cbd/roofs-1m.bin (delete it to read the tiles again).
// 2. Each outline and part in buildings.json gets the roof heights inside its footprint (see `measure`), and
//    its height is replaced where the LiDAR covers enough of it; the OSM height is kept as osmH / osmSrc, so the
//    script can run again. Buildings finished after mid-2019, or under construction then, have few roof points
//    and keep their OSM height.
// Heights are scenery: the model's walls stand 10 m above the ground whatever the height, so nothing re-records.
import fs from "fs";
import proj4 from "proj4";
import { createLazPerf } from "laz-perf";
import { AREA } from "./area.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const LIDAR = new URL("lidar/", RAW), CACHE = new URL("roofs-1m.bin", RAW);
const W1 = AREA.W, H1 = AREA.H;                       // 1 m squares
const BUILDING = 6;

// ---- GDA94 → GDA2020: ICSM GDA2020 Technical Manual, seven parameters (coordinate frame rotation) ----
// tx, ty, tz m; rx, ry, rz arc-seconds; scale ppm. Over 2 km the shift varies by well under a millimetre, so
// one shift, worked out at the tile's centre, serves every point.
function gda94to2020Shift(E, N) {
  const utm = "+proj=utm +zone=56 +south +ellps=GRS80 +units=m +no_defs";
  const [lon, lat] = proj4(utm, "+proj=longlat +ellps=GRS80 +no_defs", [E, N]);
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), d = Math.PI / 180;
  const ecef = (lo, la, h) => { const n = a / Math.sqrt(1 - e2 * Math.sin(la * d) ** 2); return [(n + h) * Math.cos(la * d) * Math.cos(lo * d), (n + h) * Math.cos(la * d) * Math.sin(lo * d), (n * (1 - e2) + h) * Math.sin(la * d)]; };
  const [X, Y, Z] = ecef(lon, lat, 0);
  const s = 1 - 0.009994e-6, as = Math.PI / 180 / 3600;
  const rx = -0.0394924 * as, ry = -0.0327221 * as, rz = -0.0328979 * as;
  const X2 = 0.06155 + s * (X + rz * Y - ry * Z), Y2 = -0.01087 + s * (-rz * X + Y + rx * Z), Z2 = -0.04019 + s * (ry * X - rx * Y + Z);
  // back to latitude and longitude (Bowring, plenty for metres), then to MGA
  const p = Math.hypot(X2, Y2), lo2 = Math.atan2(Y2, X2) / d;
  let la2 = Math.atan2(Z2, p * (1 - e2));
  for (let k = 0; k < 5; k++) { const n = a / Math.sqrt(1 - e2 * Math.sin(la2) ** 2); la2 = Math.atan2(Z2 + e2 * n * Math.sin(la2), p); }
  const [E2, N2] = proj4("+proj=longlat +ellps=GRS80 +no_defs", utm, [lo2, la2 / d]);
  return [E2 - E, N2 - N];
}

// ---- LAS header and points (laz-perf decodes; the header is read here) ----
function header(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const minor = v.getUint8(25);
  return {
    format: v.getUint8(104) & 0x3f, length: v.getUint16(105, true),
    count: minor >= 4 ? Number(v.getBigUint64(247, true)) || v.getUint32(107, true) : v.getUint32(107, true),
    scale: [v.getFloat64(131, true), v.getFloat64(139, true), v.getFloat64(147, true)],
    offset: [v.getFloat64(155, true), v.getFloat64(163, true), v.getFloat64(171, true)],
  };
}

async function readRoofs() {
  if (fs.existsSync(CACHE)) {
    const b = fs.readFileSync(CACHE);
    return new Float32Array(b.buffer, b.byteOffset, W1 * H1);
  }
  const files = fs.readdirSync(LIDAR).filter(f => /\.laz$/i.test(f));
  if (!files.length) { console.log("no .laz files in data-raw/cbd/lidar/: order the Brisbane 2019 point cloud from ELVIS"); process.exit(2); }
  const [dE, dN] = gda94to2020Shift(AREA.E0 + AREA.W / 2, AREA.N0 + AREA.H / 2);
  console.log(`GDA94 → GDA2020 here: ${dE.toFixed(3)} m east, ${dN.toFixed(3)} m north`);
  const roof = new Float32Array(W1 * H1).fill(NaN);
  const L = await createLazPerf();
  for (const f of files) {
    const t0 = performance.now();
    const buf = fs.readFileSync(new URL(f, LIDAR)), hd = header(buf);
    const ptr = L._malloc(buf.length); L.HEAPU8.set(buf, ptr);
    const zip = new L.LASZip(); zip.open(ptr, buf.length);
    const n = zip.getCount(), len = zip.getPointLength(), pp = L._malloc(len);
    const clsAt = hd.format >= 6 ? 16 : 15, clsMask = hd.format >= 6 ? 0xff : 0x1f;
    let kept = 0;
    for (let k = 0; k < n; k++) {
      zip.getPoint(pp);
      const dv = new DataView(L.HEAPU8.buffer, pp, len);   // the heap can grow, so take the view each time
      if ((dv.getUint8(clsAt) & clsMask) !== BUILDING) continue;
      const E = dv.getInt32(0, true) * hd.scale[0] + hd.offset[0] + dE;
      const N = dv.getInt32(4, true) * hd.scale[1] + hd.offset[1] + dN;
      const x = Math.floor(E - AREA.E0), y = Math.floor(AREA.N0 + AREA.H - N);
      if (x < 0 || y < 0 || x >= W1 || y >= H1) continue;
      const z = dv.getInt32(8, true) * hd.scale[2] + hd.offset[2], c = y * W1 + x;
      if (!(roof[c] >= z)) roof[c] = z;
      kept++;
    }
    zip.delete(); L._free(pp); L._free(ptr);
    console.log(`${f}: ${(n / 1e6).toFixed(1)}M points, ${(kept / 1e6).toFixed(2)}M building points in the tile, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  }
  fs.writeFileSync(CACHE, Buffer.from(roof.buffer));
  return roof;
}

const roof = await readRoofs();
let have = 0; for (const z of roof) if (z === z) have++;
console.log(`roof surface: ${(have / 1e4).toFixed(1)} ha of 1 m squares with building points`);

// ---- Each building's roof ----
// The roof heights (m above the building's base) of the 1 m squares inside a footprint that hold building points,
// and the share of its squares that do.
import { fillRings } from "./raster.mjs";
const q = (s, p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
function measure(b) {
  const v = []; let n = 0;
  fillRings(b.rings, W1, H1, 1, (x, y) => { n++; const z = roof[y * W1 + x]; if (z === z) v.push(z - b.base); });
  v.sort((a, c) => a - c);
  return { n, cover: n ? v.length / n : 0, v };
}

const PATH = new URL("buildings.json", OUT);
const list = JSON.parse(fs.readFileSync(PATH));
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
  const s = [];
  fillRings(b.rings.slice(0, b.n || 1), W1, H1, 1, (x, y) => { const z = sm[y * W1 + x]; if (z === z) s.push([x, y, z - b.base]); });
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

// Trace the edges of a set of 1 m squares into rings (outer rings only), simplified (Douglas–Peucker, 1.2 m).
function trace(cells) {
  const has = new Set(cells.map(([x, y]) => y * W1 + x)), next = new Map();
  const key = (x, y) => y * (W1 + 1) + x;
  for (const [x, y] of cells) {                   // boundary edges, square on the left (y runs south)
    const c = y * W1 + x;
    if (!has.has(c - W1)) next.set(key(x + 1, y), [x, y]);           // north edge, east → west
    if (!has.has(c + W1)) next.set(key(x, y + 1), [x + 1, y + 1]);   // south edge, west → east
    if (!has.has(c - 1) || x === 0) next.set(key(x, y), [x, y + 1]); // west edge, north → south
    if (!has.has(c + 1)) next.set(key(x + 1, y + 1), [x + 1, y]);    // east edge, south → north
  }
  const rings = [];
  while (next.size) {
    const [k0] = next.keys(); let k = k0; const pts = [];
    while (next.has(k)) { const [x, y] = next.get(k); next.delete(k); pts.push(x, y); k = key(x, y); }
    if (pts.length < 8) continue;
    let a = 0; for (let i = 0; i < pts.length; i += 2) { const j = (i + 2) % pts.length; a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1]; }
    if (a > 0 === ringSign) continue;               // a hole
    const s = dp(pts, 1.2);
    if (s.length >= 6 && Math.abs(a) / 2 >= 40) rings.push(s);
  }
  return rings;
}
let ringSign = null;   // set from a single square: the sign an outer ring has
{ const p = [1, 0, 0, 0, 0, 1, 1, 1]; let a = 0; for (let i = 0; i < 8; i += 2) { const j = (i + 2) % 8; a += p[i] * p[j + 1] - p[j] * p[i + 1]; } ringSign = !(a > 0); }
function dp(pts, tol) {
  const n = pts.length / 2, keep = new Uint8Array(n);
  // split the closed ring at its two farthest-apart points, simplify each half
  let far = 0, fd = -1; for (let i = 1; i < n; i++) { const d = (pts[2 * i] - pts[0]) ** 2 + (pts[2 * i + 1] - pts[1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const run = (i, j) => {          // i < j, indices mod n
    let md = -1, mk = -1;
    const ax = pts[2 * (i % n)], ay = pts[2 * (i % n) + 1], bx = pts[2 * (j % n)], by = pts[2 * (j % n) + 1], L = Math.hypot(bx - ax, by - ay) || 1;
    for (let k = i + 1; k < j; k++) { const px = pts[2 * (k % n)], py = pts[2 * (k % n) + 1], d = Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / L; if (d > md) { md = d; mk = k; } }
    if (md > tol) { keep[mk % n] = 1; run(i, mk); run(mk, j); }
  };
  keep[0] = keep[far] = 1; run(0, far); run(far, n);
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[2 * i], pts[2 * i + 1]);
  return out;
}

const kept = list.filter(b => !b.tier);                    // drop tiers from an earlier run
const report = { lidar: 0, kept: 0, later: [], tiered: 0, tiers: 0 };
const added = [];
kept.forEach((b, k) => {
  delete b.top;
  const s = squares(b), m = measure(b);
  if (m.cover < MIN_COVER || s.length < 4) { b.h = b.osmH; b.src = b.osmSrc; report.kept++; return; }
  const v = s.map(c => c[2]).sort((a, c) => a - c), top = q(v, 0.9);
  // A tower whose OSM height stands 25 m and two thirds again over its 2019 roof was still going up then (flown
  // Jun–Aug 2019: The One, Macrossan Residences, Upper House). Smaller gaps are OSM's error (QUT's E, B and H
  // Blocks are tagged 32–35 m on 6–7 storeys; the LiDAR's 17–21 m fits the storeys).
  if (b.osmSrc !== "guess" && b.osmH - top > 25 && b.osmH > 1.65 * top) { b.h = b.osmH; b.src = b.osmSrc; report.later.push(`${b.name || "unnamed"} (OSM ${b.osmH} m, 2019 roof ${top.toFixed(0)} m)`); return; }
  report.lidar++; b.src = "lidar";
  const cuts = b.part || b.hidden || b.open ? [] : tiersOf(v, s.length);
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
const out = [...kept, ...added];
const hsum = out.filter(b => !b.part && !b.hidden && b.src === "lidar");
console.log(`LiDAR heights: ${report.lidar} of ${kept.length}; ${report.kept} kept their OSM height (under ${MIN_COVER * 100}% roof cover: newer or missed);`);
console.log(`  ${report.later.length} kept a taller OSM height (built after the flight?): ${report.later.join("; ")}`);
console.log(`  ${report.tiered} towers split into tiers (${report.tiers} upper tiers); tallest roof ${Math.max(...out.map(b => b.h)).toFixed(1)} m`);
if (!process.argv.includes("--dry")) { fs.writeFileSync(PATH, JSON.stringify(out)); console.log(`wrote buildings.json (${(fs.statSync(PATH).size / 1024).toFixed(0)} KB)`); }
