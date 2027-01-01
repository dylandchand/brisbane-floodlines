// Land cover for the CBD's ground, for drawing only (the model never sees it): where lawn ends and paving begins,
// what lies under trees, and what the riverbank is made of. Written as one small texture so the ground shader
// gets it in a single sample (it is at WebGPU's limit of 16 textures).
//
//   public/data/cbd/landcover.webp  1 m, RGB, lossless, north up, the tile's exact box (no alpha: browsers may
//                                   premultiply it, which would wreck the other channels):
//     R  signed distance to the lawn's edge, −2 … +2 m (inside the lawn negative), (d + 2) / 4 × 255
//     G  soil under the grass: mulch, leaf litter and bare earth under trees, garden beds and woods, worn lawn;
//        0 … 1 in 16 steps (on the lawn and 2 m round it; 0 elsewhere). Off the lawn (1.6 m or more), the place
//        the paving belongs to, for its pattern: 64 · style + bearing (1 mall, 2 square, 3 park paving; see below);
//        8 on park paving 0.3–1.6 m off the lawn (paths). Footpaths take their street's class in Council's
//        streetscape hierarchy (data-raw/cbd/streetscape.geojson, cbd:fetch streetscape; optional): beside a
//        Centre street, the square's granite slabs (2) laid along the street; a laneway, the mall's setts (1); a
//        subtropical boulevard, exposed aggregate (254); neighbourhood and locality streets keep the plain footpath.
//     B  the bank: 128 none; above 128 rock (seawalls, revetments, cliffs), (128 + 127 · rock); below 128 mud
//        (the intertidal bank, mangroves), (128 − 128 · mud)
//   data-raw/cbd/landcover-preview.png  the classes over the tile, to check by eye
//
// Rules (at 0.5 m, averaged to 1 m):
//   - green: OSM parks, gardens, landuse=grass, flowerbeds, woods, scrub, grassland, pitches without a hard
//     surface, recreation grounds, commons, dog parks; less buildings, the river, the street layout's carriageways
//     and footpaths (streets.webp, which also carries mapped paths and malls), and hard areas (car parks, squares,
//     pedestrian areas, piers, playgrounds, pools, water features, anything tagged with a paved surface).
//   - parks (leisure=park) hold unmapped plazas, so inside a park, ground the 2022 photo read as paving or asphalt
//     over a large coherent patch (opened by 2.5 m, 150 m² or more) is paving too. Outside mapped areas (green or
//     hard), patches the photo read as green (lawn or canopy, opened by 1.5 m, 40 m² or more: apartment gardens,
//     courtyards, verges OSM doesn't map) are lawn, but for small ones in the city's grid that are only a street tree's
//     crown (GRIDLAND). Otherwise the photo only sets tone: its canopy share (under
//     trees) and, faintly, worn lawn. Inside mapped green it doesn't decide grass against paving, so a wet or
//     shaded lawn stays lawn; outside it, small or ragged patches are dropped, so they don't come back as blotches.
//   - the bank, within 30 m of the river (the model's river cells or the 2019 LiDAR's void over water):
//       rock where the 2019 ground drops steeply (slope over 0.6 across 2 m) toward the water, or along OSM's
//       cliffs, bare rock and embankments (the Kangaroo Point cliffs are rock wherever they are steep);
//       mud where it shelves below 1.4 m AHD (about the highest tide) in the LiDAR and in the ground as drawn
//       (the model's 5 m cells), or in OSM's mangroves, wetlands and mud;
//       grass running down to the water elsewhere, unless it is paved or built on.
//     The bank type is carried 6 m into river cells (the drawn slope down to the model's made-up bed), as mud
//     where the land above is grass.
// Sources: OpenStreetMap (ODbL); Queensland Digital Orthophoto, Brisbane CBD 2022 (via data-raw/cbd/surface.webp, CC BY-NC 4.0);
// the State's Brisbane 2019 LiDAR DEM. Run after cbd:build, cbd:survey and cbd:streets.
import { cleanPlaces } from "./placeclean.mjs";
import { GREEN, HARD } from "./greens.mjs";
import fs from "fs";
import sharp from "sharp";
import { AREA, toLocal } from "./area.mjs";
import { readOsm, areas, wayCoords } from "./osm.mjs";
import { fillRings, strokeLine } from "./raster.mjs";
import { dem } from "./lidar.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const P = 0.5, W = AREA.W / P, H = AREA.H / P, N = W * H;            // 4000 × 4200
const W1 = AREA.W, H1 = AREA.H;                                        // 1 m
const osm = readOsm(new URL("osm.xml", RAW));
const local = c => { const out = []; for (const [lon, lat] of c) out.push(...toLocal(lon, lat)); return out; };

// ---- Distance transforms (Felzenszwalb & Huttenlocher), as in streets.mjs ----
const INF = 1e20;
function edt1(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
}
// Distance (m) from each pixel of a w × h grid at `px` m to the nearest pixel where mask is 1; `near` (optional)
// receives the index of that pixel.
function distTo(mask, w = W, h = H, px = P) {
  const n = w * h, g = new Float64Array(n), m = Math.max(w, h);
  const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  for (let p = 0; p < n; p++) g[p] = mask[p] ? 0 : INF;
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < h; j++) f[j] = g[j * w + i];
    edt1(f, h, d, v, z);
    for (let j = 0; j < h; j++) g[j * w + i] = d[j];
  }
  const out = new Float32Array(n);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) f[i] = g[j * w + i];
    edt1(f, w, d, v, z);
    for (let i = 0; i < w; i++) out[j * w + i] = Math.sqrt(d[i]) * px;
  }
  return out;
}
function sdf(mask) {
  const inv = new Uint8Array(N); for (let p = 0; p < N; p++) inv[p] = mask[p] ? 0 : 1;
  const a = distTo(mask), b = distTo(inv), out = new Float32Array(N);
  for (let p = 0; p < N; p++) out[p] = mask[p] ? -(b[p] - P / 2) : a[p] - P / 2;
  return out;
}
// Separable box blur, twice (about a Gaussian), radius in pixels, on a w × h grid.
function blur(a, rad, w = W, h = H) {
  const tmp = new Float32Array(w * h);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < h; j++) { let s = 0; const row = j * w;
      for (let i = -rad; i < w; i++) { if (i + rad < w) s += a[row + i + rad]; if (i - rad - 1 >= 0) s -= a[row + i - rad - 1]; if (i >= 0) tmp[row + i] = s / (2 * rad + 1); } }
    for (let i = 0; i < w; i++) { let s = 0;
      for (let j = -rad; j < h; j++) { if (j + rad < h) s += tmp[(j + rad) * w + i]; if (j - rad - 1 >= 0) s -= tmp[(j - rad - 1) * w + i]; if (j >= 0) a[j * w + i] = s / (2 * rad + 1); } }
  }
}
const ha = m => (m.reduce((s, v) => s + (v ? 1 : 0), 0) * P * P / 1e4).toFixed(1);

// ---- Inputs ----
// The model's river cells.
const grid = fs.readFileSync(new URL("grid.bin", OUT)), GX = AREA.W / AREA.DX, GY = AREA.H / AREA.DX;
const kind = grid.subarray(GX * GY * 2, GX * GY * 3);
const cellOf = p => Math.floor(Math.floor(p / W) * P / AREA.DX) * GX + Math.floor((p % W) * P / AREA.DX);
const river = new Uint8Array(N);
for (let p = 0; p < N; p++) if (kind[cellOf(p)] === 1) river[p] = 1;
// Buildings (solid outlines and parts).
const blocked = new Uint8Array(N);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.open) fillRings(b.rings, W, H, P, (i, j) => { blocked[j * W + i] = 1; });
// The street layout (1 m): kerb distance R (−4 … 12 m), footpath distance G (−4 … 4 m), B 0 on railway corridors.
const st = await sharp(fileURL("streets.webp")).raw().toBuffer({ resolveWithObject: true });
const sc = st.info.channels;
const at1 = p => Math.min(H1 - 1, Math.floor(Math.floor(p / W) * P)) * W1 + Math.min(W1 - 1, Math.floor((p % W) * P));
const paved = new Uint8Array(N), rail = new Uint8Array(N);
for (let p = 0; p < N; p++) {
  const q = at1(p) * sc, dK = st.data[q] / 255 * 16 - 4, dF = st.data[q + 1] / 255 * 8 - 4;
  if (dK < 0 || dF < 0) paved[p] = 1;
  if (st.data[q + 2] === 0) rail[p] = 1;
}
// The photo survey's shares (1 m): R lawn, G canopy, B asphalt, A read. survey.mjs writes them to data-raw (not shipped).
const sv = await sharp(new URL("surface.webp", RAW).pathname.slice(1)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const PH = { lawn: new Float32Array(W1 * H1), can: new Float32Array(W1 * H1), hard: new Float32Array(W1 * H1), read: new Float32Array(W1 * H1) };
for (let q = 0; q < W1 * H1; q++) {
  const a = sv.data[q * 4 + 3] / 255; PH.read[q] = a;
  if (!a) continue;
  const l = sv.data[q * 4] / 255, c = sv.data[q * 4 + 1] / 255;
  PH.lawn[q] = l; PH.can[q] = c; PH.hard[q] = Math.max(0, 1 - l - c);
}
function fileURL(f) { return new URL(f, OUT).pathname.slice(1); }

// ---- OSM areas ----
const SOIL = t => t.landuse === "flowerbed" || ["wood", "scrub", "heath"].includes(t.natural) || t.landuse === "forest";
const MUD = t => t.wetland === "mangrove" || t.natural === "mangrove" || t.natural === "mud" || (t.natural === "wetland" && t.wetland !== "reedbed");
const ROCK = t => ["bare_rock", "cliff", "scree", "rock"].includes(t.natural);
const PARK = t => t.leisure === "park";

const green = new Uint8Array(N), soil = new Uint8Array(N), hard = new Uint8Array(N), mudOsm = new Uint8Array(N), rockOsm = new Uint8Array(N), park = new Uint8Array(N);
const fill = (a, m) => fillRings([...a.outer, ...a.inner].map(local), W, H, P, (i, j) => { m[j * W + i] = 1; });
let nGreen = 0;
for (const a of areas(osm, t => GREEN(t) || HARD(t) || MUD(t) || ROCK(t) || PARK(t))) {
  const t = a.tags;
  if (MUD(t)) { fill(a, mudOsm); continue; }
  if (ROCK(t)) { fill(a, rockOsm); continue; }
  if (HARD(t)) { fill(a, hard); continue; }
  if (PARK(t)) fill(a, park);
  if (GREEN(t)) { fill(a, green); nGreen++; if (SOIL(t)) fill(a, soil); }
}
// Cliffs and embankments mapped as lines: rock within 4 m where the ground is steep (below).
const rockLine = new Uint8Array(N);
for (const w of osm.ways.values()) {
  const t = w.tags;
  if (!(t.natural === "cliff" || t.man_made === "embankment")) continue;
  const c = wayCoords(osm, w); if (c) strokeLine(local(c), 4, W, H, P, (i, j) => { rockLine[j * W + i] = 1; });
}

// ---- Parks: unmapped plazas from the photo (large coherent patches it read as hard) ----
// At 1 m: hard share over the read, blurred 1.5 m, then opened by 2.5 m (erode, dilate) and kept in patches of
// 150 m² or more.
const hard1 = new Uint8Array(W1 * H1);
{
  const s = new Float32Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) s[q] = PH.read[q] > 0.4 ? PH.hard[q] : 0.3;    // unread (shade): neither
  blur(s, 1, W1, H1);
  const m = new Uint8Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) m[q] = s[q] > 0.6 ? 1 : 0;
  const inv = new Uint8Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) inv[q] = m[q] ? 0 : 1;
  const er = distTo(inv, W1, H1, 1), eroded = new Uint8Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) eroded[q] = er[q] > 2.5 ? 1 : 0;
  const di = distTo(eroded, W1, H1, 1);
  for (let q = 0; q < W1 * H1; q++) hard1[q] = di[q] <= 2.5 && m[q] ? 1 : 0;
  keepPatches(hard1, 150);
}
// Keep 4-connected patches of a 1 m mask with at least `min` squares.
function keepPatches(mask, min) {
  const seen = new Uint8Array(W1 * H1), stack = [];
  for (let q0 = 0; q0 < W1 * H1; q0++) {
    if (!mask[q0] || seen[q0]) continue;
    const comp = [q0]; seen[q0] = 1; stack.push(q0);
    while (stack.length) {
      const q = stack.pop(), i = q % W1;
      for (const r of [q - 1, q + 1, q - W1, q + W1]) {
        if (r < 0 || r >= W1 * H1 || (r === q - 1 && i === 0) || (r === q + 1 && i === W1 - 1)) continue;
        if (mask[r] && !seen[r]) { seen[r] = 1; comp.push(r); stack.push(r); }
      }
    }
    if (comp.length < min) for (const q of comp) mask[q] = 0;
  }
}

// ---- Green the photo saw outside mapped areas: lawn and canopy share over the read, blurred 1.5 m, opened by
// 1.5 m and kept in patches of 40 m² or more (apartment gardens, verges, courtyards OSM doesn't map). Shade the
// photo couldn't read counts as half. Small specks and ragged edges go, so they don't come back as blotches.
const green1 = new Uint8Array(W1 * H1);
{
  const s = new Float32Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) s[q] = PH.read[q] > 0.4 ? PH.lawn[q] + PH.can[q] : 0.5;
  blur(s, 1, W1, H1);
  const m = new Uint8Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) m[q] = s[q] > 0.55 ? 1 : 0;
  const inv = new Uint8Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) inv[q] = m[q] ? 0 : 1;
  const er = distTo(inv, W1, H1, 1), eroded = new Uint8Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) eroded[q] = er[q] > 1.5 ? 1 : 0;
  const di = distTo(eroded, W1, H1, 1);
  for (let q = 0; q < W1 * H1; q++) green1[q] = di[q] <= 1.5 && m[q] ? 1 : 0;
  keepPatches(green1, 40);
}

// ---- The bank ----
// Ground at 1 m from the 2019 DEM (2014 where 2019 is void, NaN over water in both); water = void in both, or a
// river cell. Slope over 2 m from a 3 × 3 mean.
const z19 = dem(2019), z14 = dem(2014), Z = new Float32Array(W1 * H1);
const water1 = new Uint8Array(W1 * H1);
for (let q = 0; q < W1 * H1; q++) {
  const v = Number.isFinite(z19[q]) ? z19[q] : z14[q];
  Z[q] = Number.isFinite(v) ? v : NaN;
  const i = q % W1, j = Math.floor(q / W1);
  if (!Number.isFinite(v) || kind[Math.floor(j / AREA.DX) * GX + Math.floor(i / AREA.DX)] === 1) water1[q] = 1;
}
const Zs = new Float32Array(W1 * H1);
for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) {
  let s = 0, n = 0;
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
    const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= W1 || y >= H1) continue;
    const v = Z[y * W1 + x]; if (Number.isFinite(v)) { s += v; n++; }
  }
  Zs[j * W1 + i] = n ? s / n : NaN;
}
const slope = new Float32Array(W1 * H1);
for (let j = 1; j < H1 - 1; j++) for (let i = 1; i < W1 - 1; i++) {
  const q = j * W1 + i, gx = (Zs[q + 1] - Zs[q - 1]) / 2, gy = (Zs[q + W1] - Zs[q - W1]) / 2;
  slope[q] = Number.isFinite(gx) && Number.isFinite(gy) ? Math.hypot(gx, gy) : 0;
}
const dWater1 = distTo(water1, W1, H1, 1);
// The ground as the page draws it: the model's 5 m cells, bilinear between their centres (layout.js sampleCells).
// The model's ground is a mean over each cell and differs from the 1 m LiDAR at the bank (under the Riverside
// Expressway it stands 4 m above the mud the LiDAR saw), so mud is decided on this, not on the LiDAR.
const zCell = new Int16Array(grid.buffer, grid.byteOffset, GX * GY), Zd = new Float32Array(W1 * H1);
for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) {
  const gi = Math.max(0, Math.min(GX - 1.001, (i + 0.5) / AREA.DX - 0.5)), gj = Math.max(0, Math.min(GY - 1.001, (j + 0.5) / AREA.DX - 0.5));
  const i0 = Math.floor(gi), j0 = Math.floor(gj), u = gi - i0, v = gj - j0, c = j0 * GX + i0;
  Zd[j * W1 + i] = ((zCell[c] * (1 - u) + zCell[c + 1] * u) * (1 - v) + (zCell[c + GX] * (1 - u) + zCell[c + GX + 1] * u) * v) / 100;
}
// Rock: steep within 30 m of the water and no more than 12 m above it (seawalls, revetments, cliffs at the
// water), or steep along a mapped cliff or embankment, or mapped bare rock. Mud: shelving below 1.4 m AHD within
// 40 m of the water, or mapped mangrove, wetland or mud. Both as shares over 2 m, at 1 m.
const rock1 = new Float32Array(W1 * H1), mud1 = new Float32Array(W1 * H1);
const p0 = q => { const i = q % W1, j = Math.floor(q / W1); return Math.min(H - 1, 2 * j) * W + Math.min(W - 1, 2 * i); };
for (let q = 0; q < W1 * H1; q++) {
  if (water1[q]) continue;
  const p = p0(q), z = Zs[q], d = dWater1[q];
  if (blocked[p] || rail[p]) continue;
  const steep = slope[q] > 0.6;
  if (rockOsm[p] || (steep && (rockLine[p] || (d < 30 && z < 14)))) rock1[q] = 1;
  else if (mudOsm[p] || (d < 40 && z < 1.4 && Zd[q] < 1.4 && slope[q] < 0.35)) mud1[q] = 1;
}
// Clean specks: a rock or mud pixel needs 5 of its 3 × 3 to agree; then a 2 m blur for soft edges.
for (const m of [rock1, mud1]) {
  const c = m.slice();
  for (let j = 1; j < H1 - 1; j++) for (let i = 1; i < W1 - 1; i++) {
    const q = j * W1 + i; let n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) n += c[q + b * W1 + a];
    m[q] = n >= 5 ? 1 : 0;
  }
}
// Carry the bank 6 m into the river cells (the drawn slope to the model's bed): nearest bank pixel's type, mud
// where that is grass or anything else.
{
  const land = new Uint8Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) land[q] = water1[q] ? 0 : 1;
  // nearest land pixel by a two-pass propagation of the source index (approximate, enough within 6 m)
  const src = new Int32Array(W1 * H1).fill(-1), dd = new Float32Array(W1 * H1).fill(1e9);
  for (let q = 0; q < W1 * H1; q++) if (land[q]) { src[q] = q; dd[q] = 0; }
  const relax = (q, r) => { if (src[r] < 0) return; const s = src[r], dx = (s % W1) - (q % W1), dy = Math.floor(s / W1) - Math.floor(q / W1), d = dx * dx + dy * dy; if (d < dd[q]) { dd[q] = d; src[q] = s; } };
  for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) { const q = j * W1 + i; if (i) relax(q, q - 1); if (j) { relax(q, q - W1); if (i) relax(q, q - W1 - 1); if (i < W1 - 1) relax(q, q - W1 + 1); } }
  for (let j = H1 - 1; j >= 0; j--) for (let i = W1 - 1; i >= 0; i--) { const q = j * W1 + i; if (i < W1 - 1) relax(q, q + 1); if (j < H1 - 1) { relax(q, q + W1); if (i < W1 - 1) relax(q, q + W1 + 1); if (i) relax(q, q + W1 - 1); } }
  for (let q = 0; q < W1 * H1; q++) {
    if (land[q] || dd[q] > 36 || src[q] < 0) continue;
    if (rock1[src[q]]) rock1[q] = 1; else mud1[q] = 1;
  }
}
// Rock bands on the 1 m DEM are a few metres wide (a seawall's face, a cliff); the drawn ground slopes over 5 m
// cells, so widen rock by 2 m (not onto buildings or rail) before softening both.
{
  const d = distTo(rock1.map(v => v > 0.5 ? 1 : 0), W1, H1, 1);
  for (let q = 0; q < W1 * H1; q++) { const p = p0(q); if (d[q] <= 2 && !blocked[p] && !rail[p]) { rock1[q] = 1; mud1[q] = 0; } }
}
blur(rock1, 1, W1, H1); blur(mud1, 1, W1, H1);

// Grass down to the water: open, unpaved, unbuilt land within 15 m of the water and not rock or mud.
const bankGrass = new Uint8Array(N);
for (let p = 0; p < N; p++) {
  const i = Math.floor((p % W) * P), j = Math.floor(Math.floor(p / W) * P), q = j * W1 + i;
  if (water1[q] || dWater1[q] > 15 || rock1[q] > 0.5 || mud1[q] > 0.5) continue;
  if (blocked[p] || paved[p] || hard[p] || rail[p] || river[p]) continue;
  bankGrass[p] = 1;
}

// ---- Crowns over paving ----
// From the air a street tree's crown is as green as a lawn. Out where the houses are there is mostly grass under it; inside the
// city's grid (between Alice Street, North Quay, Turbot Street and the river) there is footpath, and the patch lay on the paving
// in front of the shops as a green puddle. So there a patch of under 120 m² that is nearly all crown (0.85), lies level (the bank
// behind a wall stays green) and doesn't join a mapped lawn is left as paving. The bigger ones look like the offices' gardens they are.
const GRIDLAND = [[570, 720], [700, 410], [920, 290], [1330, 110], [1560, 430], [1470, 850], [1420, 990], [1120, 1280], [940, 1250], [670, 900]];   // local metres
{
  const inGrid = (x, y) => { let c = false; for (let i = 0, j = GRIDLAND.length - 1; i < GRIDLAND.length; j = i++) { const [a, b] = GRIDLAND[i], [d, e] = GRIDLAND[j]; if ((b > y) !== (e > y) && x < (d - a) * (y - b) / (e - b) + a) c = !c; } return c; };
  const mapped = p => green[p] || bankGrass[p] || park[p], free = q => { const p = p0(q); return green1[q] && !mapped(p) && !blocked[p] && !paved[p] && !hard[p] && !rail[p] && !river[p]; };
  const seen = new Uint8Array(W1 * H1); let n = 0, m2 = 0;
  for (let q0 = 0; q0 < W1 * H1; q0++) {
    if (seen[q0] || !inGrid(q0 % W1, Math.floor(q0 / W1)) || !free(q0)) continue;
    const comp = [q0]; seen[q0] = 1; let can = 0, all = 0, joins = 0; const lean = [];
    for (let k = 0; k < comp.length; k++) {
      const q = comp[k]; can += PH.can[q]; all += PH.can[q] + PH.lawn[q]; lean.push(slope[q]);
      for (const r of [q - 1, q + 1, q - W1, q + W1]) { if (r < 0 || r >= W1 * H1) continue; if (!seen[r] && free(r)) { seen[r] = 1; comp.push(r); } else if (mapped(p0(r)) && !blocked[p0(r)] && !paved[p0(r)]) joins++; }
    }
    lean.sort((a, b) => a - b);
    if (comp.length >= 120 || can < 0.85 * all || lean[lean.length >> 1] > 0.12 || joins > 3) continue;
    for (const q of comp) green1[q] = 0; n++; m2 += comp.length;
  }
  console.log(`crowns over the grid's paving, no longer lawn: ${n} patches, ${m2} m²`);
}

// ---- Lawn ----
const lawn = new Uint8Array(N);
let plazas = 0, photoLawn = 0;
for (let p = 0; p < N; p++) {
  if (blocked[p] || river[p] || rail[p] || paved[p] || hard[p]) continue;
  const q = at1(p);
  if (mudOsm[p] || (rock1[q] > 0.5) || (mud1[q] > 0.5)) continue;
  if (green[p] || bankGrass[p]) { lawn[p] = 1; continue; }
  if (green1[q] && !park[p]) { lawn[p] = 1; photoLawn++; continue; }
  if (park[p]) { if (hard1[q]) plazas++; else lawn[p] = 1; }
}
// Close by 1 m so slivers between a path and a bed don't flicker, then the signed distance.
const dLawn = sdf(lawn);
blur(dLawn, 1);

// ---- Soil under the grass: canopy share (photo), beds and woods, worn lawn (faint) ----
const soil1 = new Float32Array(W1 * H1);
for (let q = 0; q < W1 * H1; q++) soil1[q] = PH.read[q] > 0.2 ? Math.min(1, PH.can[q] + 0.35 * PH.hard[q]) : 0.4;
blur(soil1, 3, W1, H1);
for (let p = 0; p < N; p++) if (soil[p]) soil1[at1(p)] = Math.max(soil1[at1(p)], 0.9);

// ---- Places, for the paving's pattern (grounddetail.js): G off the lawn ----
// Malls (pedestrian areas shaped like a street: the Queen Street Mall, Albert Street's blocks) take style 1, other
// pedestrian areas and squares style 2, paving inside parks (South Bank's promenade and plazas, the Gardens' paths)
// style 3; each with the direction its paving runs. Written only 1.6 m or more off the lawn, so the soil the ground
// reads on the lawn (bilinear, from texels within about 1.4 m) never takes a place's code.
//   G = 64 · style + a, a = 0 … 59 the paving's bearing in 3° steps (atan2 of local y over x, mod 180°); 254 a path
//   through a park (paving under 6 m wide, which has no one direction: concrete with exposed aggregate); and nearer
//   the lawn (0.3–1.6 m), park paving is 8 (read as a path).
const place1 = new Uint8Array(W1 * H1), pk1 = new Uint8Array(W1 * H1), ANG = 60, PATH = 64 * 3 + 62, PATH_NEAR = 8;
const angCode = a => ((Math.round(((a % Math.PI) + Math.PI) % Math.PI / (Math.PI / ANG))) % ANG);
const kerb1 = q => st.data[q * sc] / 255 * 16 - 4;
const placeStats = { mall: 0, square: 0, park: 0, path: 0, places: [] };
{
  const PED = t => (t.highway === "pedestrian" && (t.area === "yes" || t.type === "multipolygon")) || t["area:highway"] === "pedestrian" || t.place === "square";
  const list = [];
  for (const a of areas(osm, PED)) {
    const outer = a.outer.map(local), inner = a.inner.map(local);
    const px = []; fillRings([...outer, ...inner], W1, H1, 1, (i, j) => px.push(j * W1 + i));
    if (px.length < 300) continue;
    // Its walls' main bearing (mod 90°): the outline's edges as a histogram in 1° bins, weighted by length, smoothed
    // over ±3°, its peak. Its shape from the spread of its squares (their covariance): long and narrow is a mall,
    // whose paving runs along its long axis (the bearing or the one at right angles to it, whichever is nearer).
    const hist = new Float64Array(90);
    for (const r of outer) for (let k = 0; k + 3 < r.length; k += 2) {
      const dx = r[k + 2] - r[k], dy = r[k + 3] - r[k + 1], L = Math.hypot(dx, dy);
      if (L > 0.01) hist[Math.floor(((Math.atan2(dy, dx) * 180 / Math.PI) % 90 + 90) % 90) % 90] += L;
    }
    let bd = 0, bv = -1;
    for (let d = 0; d < 90; d++) { let s = 0; for (let e = -3; e <= 3; e++) s += hist[(d + e + 90) % 90]; if (s > bv) { bv = s; bd = d; } }
    let mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0;
    for (const q of px) { mx += q % W1; my += Math.floor(q / W1); } mx /= px.length; my /= px.length;
    for (const q of px) { const x = q % W1 - mx, y = Math.floor(q / W1) - my; sxx += x * x; syy += y * y; sxy += x * y; }
    const tr = (sxx + syy) / 2, det = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy), l1 = tr + det, l2 = Math.max(1e-6, tr - det);
    const axis = 0.5 * Math.atan2(2 * sxy, sxx - syy), aspect = Math.sqrt(l1 / l2);
    const t0 = (bd + 0.5) * Math.PI / 180, diff = t => Math.abs(Math.atan2(Math.sin(2 * (t - axis)), Math.cos(2 * (t - axis))));
    const along = diff(t0) <= diff(t0 + Math.PI / 2) ? t0 : t0 + Math.PI / 2;
    const mall = a.tags.place !== "square" && (a.tags.name === "Queen Street Mall" || (aspect > 2.5 && px.length > 500));
    list.push({ px, style: mall ? 1 : 2, a: along, name: a.tags.name || a.id, area: px.length });
  }
  // Larger places first, so a small square inside a mall keeps the mall's paving only where it isn't its own.
  list.sort((p, q) => q.area - p.area);
  for (const p of list) {
    const c = 64 * p.style + angCode(p.a);
    for (const q of p.px) place1[q] = c;
    placeStats[p.style === 1 ? "mall" : "square"] += p.px.length; placeStats.places.push(`${p.name} (${p.style === 1 ? "mall" : "square"} ${p.px.length} m²)`);
  }
  // Paving inside parks: not lawn, 3 m or more behind any kerb, not built, rail or river, not a place already.
  const pk = new Uint8Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) {
    const i = q % W1, j = Math.floor(q / W1), p = 2 * j * W + 2 * i;
    if (place1[q] || !park[p] || lawn[p] || blocked[p] || rail[p] || river[p] || water1[q] || kerb1(q) < 3) continue;
    pk[q] = 1; pk1[q] = 1;
  }
  // Each connected patch (4-way) runs along its own boundary's main direction: the direction of the mask's edges
  // (a 2 m blur of it, its gradient), as a histogram of bearings mod 90° in 1° bins, smoothed over ±3°, its peak.
  const sm = new Float32Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) sm[q] = pk[q];
  blur(sm, 2, W1, H1);
  // Paths: where no square 4 m round holds paving 3 m from its edge (the paving there is under 6 m wide).
  const notPk = new Uint8Array(W1 * H1); for (let q = 0; q < W1 * H1; q++) notPk[q] = pk[q] ? 0 : 1;
  const inset = distTo(notPk, W1, H1, 1), wide = new Uint8Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) wide[q] = inset[q] >= 3 ? 1 : 0;
  const toWide = distTo(wide, W1, H1, 1), narrow = new Uint8Array(W1 * H1);
  for (let q = 0; q < W1 * H1; q++) narrow[q] = pk[q] && toWide[q] > 2.5 ? 1 : 0;
  const seen = new Uint8Array(W1 * H1), stack = [];
  for (let q0 = 0; q0 < W1 * H1; q0++) {
    if (!pk[q0] || seen[q0]) continue;
    const comp = [q0]; seen[q0] = 1; stack.push(q0);
    while (stack.length) {
      const q = stack.pop(), i = q % W1;
      for (const r of [q - 1, q + 1, q - W1, q + W1]) {
        if (r < 0 || r >= W1 * H1 || (r === q - 1 && i === 0) || (r === q + 1 && i === W1 - 1)) continue;
        if (pk[r] && !seen[r]) { seen[r] = 1; comp.push(r); stack.push(r); }
      }
    }
    if (comp.length < 40) continue;
    const hist = new Float64Array(90);
    for (const q of comp) {
      const i = q % W1, j = Math.floor(q / W1); if (i < 1 || j < 1 || i >= W1 - 1 || j >= H1 - 1) continue;
      const gx = sm[q + 1] - sm[q - 1], gy = sm[q + W1] - sm[q - W1], g = Math.hypot(gx, gy); if (g < 0.02) continue;
      const deg = ((Math.atan2(gy, gx) * 180 / Math.PI) % 90 + 90) % 90; hist[Math.floor(deg) % 90] += g;
    }
    let bd = 0, bv = -1;
    for (let d = 0; d < 90; d++) { let s = 0; for (let e = -3; e <= 3; e++) s += hist[(d + e + 90) % 90]; if (s > bv) { bv = s; bd = d; } }
    const c = 64 * 3 + angCode((bd + 0.5) * Math.PI / 180);
    for (const q of comp) place1[q] = narrow[q] ? PATH : c;
    placeStats.park += comp.length; for (const q of comp) if (narrow[q]) placeStats.path++;
  }
}

// ---- Footpaths by Council's streetscape class ----
// Each footpath square (behind the kerb, inside the footpath's edge: streets.webp R and G) that isn't a place already
// takes the class of the nearest of Council's street lines within 16 m, laid along that line. Which paving each
// class gets is a rule after Council's streetscape standards (natural stone in the city centre), not surveyed.
const ssStats = { centre: 0, lane: 0, boulevard: 0 };
if (fs.existsSync(new URL("streetscape.geojson", RAW))) {
  const CLASS = d => /^Centre street/.test(d) ? 2 : /^Laneway/.test(d) ? 1 : /^Subtropical boulevard/.test(d) ? 3 : 0;
  const segs = new Map(), B = 16, key = (i, j) => j * 1000 + i;
  for (const ft of JSON.parse(fs.readFileSync(new URL("streetscape.geojson", RAW))).features) {
    const k = CLASS(ft.properties.OVL2_DESC || ""); if (!ft.geometry) continue;   // every class, so the nearest street decides
    const lines = ft.geometry.type === "MultiLineString" ? ft.geometry.coordinates : [ft.geometry.coordinates];
    for (const ln of lines) for (let i = 1; i < ln.length; i++) {
      const ax = ln[i - 1][0] - AREA.E0, ay = AREA.N0 + AREA.H - ln[i - 1][1], bx = ln[i][0] - AREA.E0, by = AREA.N0 + AREA.H - ln[i][1];
      const sg = [ax, ay, bx, by, k];
      for (let j = Math.floor((Math.min(ay, by) - B) / B); j <= Math.floor((Math.max(ay, by) + B) / B); j++)
        for (let ii = Math.floor((Math.min(ax, bx) - B) / B); ii <= Math.floor((Math.max(ax, bx) + B) / B); ii++) {
          const kk = key(ii, j); if (!segs.has(kk)) segs.set(kk, []); segs.get(kk).push(sg);
        }
    }
  }
  for (let q = 0; q < W1 * H1; q++) {
    if (place1[q] || kerb1(q) <= 0.2 || st.data[q * sc + 1] / 255 * 8 - 4 >= 0) continue;
    const x = q % W1 + 0.5, y = Math.floor(q / W1) + 0.5, list = segs.get(key(Math.floor(x / B), Math.floor(y / B)));
    if (!list) continue;
    let best = null, bd = 16;
    for (const [ax, ay, bx, by, k] of list) {
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
      const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (d < bd) { bd = d; best = [k, Math.atan2(dy, dx)]; }
    }
    if (!best || !best[0]) continue;
    const [k, a] = best;
    place1[q] = k === 3 ? PATH : 64 * k + angCode(a);
    ssStats[k === 2 ? "centre" : k === 1 ? "lane" : "boulevard"]++;
  }
}

// ---- Output at 1 m ----
const out = Buffer.alloc(W1 * H1 * 3);
const qz = (v, lo, hi) => Math.max(0, Math.min(255, Math.round((v - lo) / (hi - lo) * 255)));
let nRock = 0, nMud = 0;
for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) {
  const ps = [2 * j * W + 2 * i, 2 * j * W + 2 * i + 1, (2 * j + 1) * W + 2 * i, (2 * j + 1) * W + 2 * i + 1];
  const m = a => (a[ps[0]] + a[ps[1]] + a[ps[2]] + a[ps[3]]) / 4, q = j * W1 + i, o = q * 3;
  const dl = m(dLawn);
  out[o] = qz(dl, -2, 2);
  // Soil only matters on the lawn; a place's code only 1.6 m or more off it (see above). Nearer the lawn, park paving
  // (a path 2–3 m wide is all within 1.6 m of it) carries PATH_NEAR instead of soil: 8, which no soil value is, and
  // low enough (under 0.1 of full) that where the lawn's soil read takes some of it, the soil hardly moves.
  out[o + 1] = dl >= 1.6 && place1[q] ? place1[q] : dl >= 0.3 && dl < 1.6 && pk1[q] ? PATH_NEAR : dl < 2 ? 17 * Math.round(15 * Math.max(0, Math.min(1, soil1[q]))) : 0;
  const r = rock1[q], u = mud1[q];
  out[o + 2] = Math.max(0, Math.min(255, Math.round(128 + 127 * r - 128 * u * (1 - r))));
  if (r > 0.5 && !water1[q]) nRock++; if (u > 0.5 && !water1[q]) nMud++;
}
cleanPlaces(out, W1, H1);
await sharp(out, { raw: { width: W1, height: H1, channels: 3 } }).webp({ lossless: true, effort: 6, exact: true }).toFile(fileURL("landcover.webp"));

// Preview: lawn green (soil browner), paving pale, rock grey, mud dark brown, river blue, buildings dark.
const pv = Buffer.alloc(W1 * H1 * 3);
for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) {
  const q = j * W1 + i, p = 2 * j * W + 2 * i, o = q * 3, s = soil1[q];
  let c = blocked[p] ? [90, 90, 100] : paved[p] ? [215, 210, 200] : [235, 232, 222];
  if (dLawn[p] < 0) c = [Math.round(95 + 60 * s), Math.round(150 - 40 * s), Math.round(70 - 10 * s)];
  if (water1[q]) c = [70, 100, 130];
  if (rock1[q] > 0.5) c = [140, 130, 120]; else if (mud1[q] > 0.5) c = [95, 75, 55];
  pv.set(c, o);
}
await sharp(pv, { raw: { width: W1, height: H1, channels: 3 } }).png().toFile(new URL("landcover-preview.png", RAW).pathname.slice(1));

console.log(`${nGreen} green areas; lawn ${ha(lawn)} ha (of which bank grass ${ha(bankGrass)} ha), photo plazas in parks ${(plazas * P * P / 1e4).toFixed(1)} ha, photo green outside mapped areas ${(photoLawn * P * P / 1e4).toFixed(1)} ha, hard areas ${ha(hard)} ha`);
console.log(`bank: rock ${(nRock / 1e4).toFixed(2)} ha, mud ${(nMud / 1e4).toFixed(2)} ha (land only)`);
console.log(`footpaths by Council's streetscape class: centre streets ${(ssStats.centre / 1e4).toFixed(2)} ha, laneways ${(ssStats.lane / 1e4).toFixed(2)} ha, subtropical boulevards ${(ssStats.boulevard / 1e4).toFixed(2)} ha`);
console.log(`places: malls ${(placeStats.mall / 1e4).toFixed(2)} ha, squares ${(placeStats.square / 1e4).toFixed(2)} ha, park paving ${(placeStats.park / 1e4).toFixed(2)} ha, of it paths ${(placeStats.path / 1e4).toFixed(2)} ha (${placeStats.places.join(", ")})`);
console.log(`landcover.webp: ${(fs.statSync(new URL("landcover.webp", OUT)).size / 1024).toFixed(0)} KB`);
