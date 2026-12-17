// The land beyond the tile, for the backdrop drawn at eye level (src/world/backdrop.js): a square 24 km across
// centred on the tile, out to Mt Coot-tha (6.5 km west) and the airport (8 km north-east). Run after
// `npm run cbd:fetch backdrop`; about a minute the first time (it streams the OpenStreetMap extract once and
// caches what it needs in data-raw/cbd/backdrop/osm-areas.json), seconds after.
//
// Writes to public/data/cbd/:
//   backdrop.bin   "FLBD", Uint32 header length, header JSON, then one gzip blob:
//                  ground  Int16 [nz × nx], decimetres AHD, at the grid's vertices (rows north to south)
//                  water   Uint8 [nz × nx]: 0 land; k (1…) river joined to the tile's k-th river crossing; 255 other water
//                  then the buildings, in columns of nb each: x, z Int16 (0.5 m, world: metres east and south of the
//                  tile's middle), base Int16 (dm AHD, the lowest ground under it), length, width Uint16 (0.1 m),
//                  height Uint16 (0.1 m), angle Uint8 (of the length, π / 256 steps), kind Uint8
//   backdrop.webp  the colour of the land from the State's aerial imagery, 1024², laid out on the grid's own lines
//                  (u = the vertex column / (nx − 1), v = row / (nz − 1)), so a pixel near the tile covers 6 m and one
//                  at the edge 80 m; backdrop-low.webp at 512² for phones
//   backdrop-near.webp  the imagery within 600 m of the tile at 2.5 m (1280 × 1320, world-aligned, north up), which
//                  the page lays over the first near the tile (not on phones)
// and data-raw/cbd/backdrop/preview.png, a plan view to check by eye.
//
// The grid: lines 20 m apart across the tile's width (they carry the strips north and south of it), then spacing
// growing with the distance from the tile, 20 m + 2.5% of it, up to 250 m. Its hole is the tile plus about 22 m, which
// the page closes with a skirt to the tile's own edge cells (heights from the model's ground).
// Heights: QldDem at 20 m (the State's latest public LiDAR DEM, bathymetry under the river), averaged over each
// vertex's footprint and pulled toward the footprint's highest point, so far ridges keep their skyline.
// Water: OpenStreetMap's water areas; water joined (outside the tile) to where the river leaves the tile carries the
// index of that crossing, so the page can hold it at the level the model has there.
// Buildings: OpenStreetMap footprints as boxes (the smallest rectangle round each): every one 12 m or taller in the
// square, and the rest within 2.6 km of the tile (about 28,000 in all). Heights from OSM's height or levels, else by type.
import fs from "fs";
import zlib from "zlib";
import sharp from "sharp";
import { AREA, BACK, backLonLat } from "./area.mjs";
import { readExtract } from "./extract.mjs";
import { fillRings } from "./raster.mjs";
import { png } from "./png.mjs";

const RAW = new URL("../../data-raw/cbd/backdrop/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const HALF = BACK.HALF, PX = 20, N = 2 * HALF / PX;                  // the DEM: 1200² at 20 m
const XE = AREA.W / 2 - AREA.DX / 2, ZE = AREA.H / 2 - AREA.DX / 2;  // the tile's drawn edge (its edge cells' centres), world m
const XH = XE + 22.5, ZH = ZE + 22.5;                                // the grid's hole
const LOW_R = +(process.env.BACK_LOW_R || 2600), TALL = 12, NEAR_R = 600;

// ---- inputs
const need = f => { const u = new URL(f, RAW); if (!fs.existsSync(u)) throw new Error(`missing ${u.pathname}: run npm run cbd:fetch backdrop`); return u; };
const cache = new URL("osm-areas.json", RAW);
if (!fs.existsSync(cache)) {
  const t = Date.now();
  const a = await readExtract(need("Brisbane.osm.gz"), backLonLat(600));
  fs.writeFileSync(cache, JSON.stringify(a));
  console.log(`osm-areas.json: ${a.length} areas in ${((Date.now() - t) / 1000).toFixed(0)} s`);
}
const areas = JSON.parse(fs.readFileSync(cache, "utf8"));
const demBuf = fs.readFileSync(need("qlddem-20m.bsq"));
const dem = new Float32Array(demBuf.buffer.slice(demBuf.byteOffset, demBuf.byteOffset + N * N * 4));
const meta = JSON.parse(fs.readFileSync(new URL("meta.json", OUT), "utf8"));
const grid = fs.readFileSync(new URL("grid.bin", OUT)), NXt = meta.NX, NYt = meta.NY;
const kind = grid.subarray(NXt * NYt * 2, NXt * NYt * 3);

// World (x east, z south of the tile's middle) to DEM pixel coordinates (centres at whole numbers).
const px = x => (x + HALF) / PX - 0.5;
const demAt = (x, z) => {
  const fx = Math.max(0, Math.min(N - 1.001, px(x))), fz = Math.max(0, Math.min(N - 1.001, px(z)));
  const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, k = j * N + i;
  return (dem[k] * (1 - a) + dem[k + 1] * a) * (1 - b) + (dem[k + N] * (1 - a) + dem[k + N + 1] * a) * b;
};
// Local tile metres (x east from its west edge, y south from its north edge) to world.
const wx = x => x - AREA.W / 2, wz = y => y - AREA.H / 2;

// ---- water mask at 20 m, in DEM pixels
const water = new Uint8Array(N * N);
const isWater = t => t.natural === "water" || t.waterway === "riverbank" || t.landuse === "reservoir" || t.landuse === "basin" || (t.water && t.natural !== "wetland");
for (const a of areas) {
  if (!isWater(a.tags) || a.tags.building) continue;
  const rings = [...a.outer, ...a.inner].map(r => r.map((v, k) => (k % 2 ? wz(v) : wx(v)) + HALF));
  fillRings(rings, N, N, PX, (i, j) => { water[j * N + i] = 1; });
}
const inTile = (x, z, m = 0) => Math.abs(x) < XE + m && Math.abs(z) < ZE + m;

// ---- where the river leaves the tile: runs of river (channel) cells along its edge, in the order N, E, S, W
const runs = [];
{
  const side = [];
  for (let i = 0; i < NXt; i++) side.push(i);
  for (let j = 0; j < NYt; j++) side.push(j * NXt + NXt - 1);
  for (let i = NXt - 1; i >= 0; i--) side.push((NYt - 1) * NXt + i);
  for (let j = NYt - 1; j >= 0; j--) side.push(j * NXt);
  let cur = null, gap = 0;
  for (const c of side) {
    if (kind[c] === 1) { if (!cur) runs.push(cur = []); if (!cur.includes(c)) cur.push(c); gap = 0; }
    else if (cur && ++gap > 2) cur = null;
  }
  // a run across a corner (the last and first) is one
  if (runs.length > 1 && kind[side[0]] === 1 && kind[side[side.length - 1]] === 1) runs[0].unshift(...runs.pop());
}
const cellXY = c => [((c % NXt) - (NXt - 1) / 2) * AREA.DX, (((c / NXt) | 0) - (NYt - 1) / 2) * AREA.DX];
// Seeds: water pixels just outside each run, then a breadth-first walk over the water outside the tile labels each
// pixel with the crossing it is nearest to along the water.
const label = new Uint8Array(N * N), queue = new Int32Array(N * N);
let qh = 0, qt = 0;
runs.forEach((run, k) => {
  for (const c of run) {
    const [x, z] = cellXY(c);
    for (let d = 10; d <= 70; d += 10) {
      const ox = Math.abs(x) >= XE - 1 ? Math.sign(x) * d : 0, oz = Math.abs(z) >= ZE - 1 ? Math.sign(z) * d : 0;
      const i = Math.round(px(x + ox)), j = Math.round(px(z + oz)), p = j * N + i;
      if (i < 0 || j < 0 || i >= N || j >= N || label[p] || inTile(x + ox, z + oz)) continue;
      label[p] = k + 1; queue[qt++] = p;
    }
  }
});
while (qh < qt) {
  const p = queue[qh++], i = p % N, j = (p / N) | 0;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const ii = i + di, jj = j + dj, q = jj * N + ii;
    if (ii < 0 || jj < 0 || ii >= N || jj >= N || label[q] || !water[q]) continue;
    if (inTile(-HALF + (ii + 0.5) * PX, -HALF + (jj + 0.5) * PX)) continue;
    label[q] = label[p]; queue[qt++] = q;
  }
}
for (let p = 0; p < N * N; p++) if (water[p] && !label[p]) label[p] = 255;
console.log(`river crossings: ${runs.map(r => r.length + " cells").join(", ")}; river pixels ${[...label].filter(v => v && v < 255).length}`);

// ---- grid lines
function lines(inner) {
  const out = [], n = Math.round(2 * inner / 20);
  for (let k = 0; k <= n; k++) out.push(-inner + 2 * inner * k / n);
  const outward = [];
  for (let x = inner; x < HALF - 1;) { const s = Math.min(250, 20 + 0.025 * (x - inner)); x = Math.min(HALF, x + s); if (HALF - x < 0.4 * s) x = HALF; outward.push(x); }
  return [...outward.slice().reverse().map(v => -v), ...out, ...outward];
}
const xs = lines(XH), zs = lines(ZH), nx = xs.length, nz = zs.length;
const hole = (i, j) => Math.abs(xs[i]) < XH - 0.01 && Math.abs(zs[j]) < ZH - 0.01;   // strictly inside: not drawn
const step = (a, k) => ((a[Math.min(a.length - 1, k + 1)] - a[Math.max(0, k - 1)]) / (k > 0 && k < a.length - 1 ? 2 : 1));

// ---- heights and water at the vertices
const ground = new Int16Array(nx * nz), wflag = new Uint8Array(nx * nz);
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
  const v = j * nx + i;
  if (hole(i, j)) continue;
  const x = xs[i], z = zs[j], sx = step(xs, i), sz = step(zs, j);
  // footprint: the vertex's share of the grid, sampled every ≤ 20 m
  const ni = Math.max(1, Math.round(sx / PX)), nj = Math.max(1, Math.round(sz / PX));
  let sum = 0, mx = -Infinity, cnt = 0;
  const votes = new Map();
  for (let b = 0; b < nj; b++) for (let a = 0; a < ni; a++) {
    const X = x + ((a + 0.5) / ni - 0.5) * sx, Z = z + ((b + 0.5) / nj - 0.5) * sz;
    const h = demAt(X, Z); sum += h; mx = Math.max(mx, h); cnt++;
    const ii = Math.round(px(X)), jj = Math.round(px(Z));
    const l = ii >= 0 && jj >= 0 && ii < N && jj < N ? label[jj * N + ii] : 0;
    votes.set(l, (votes.get(l) || 0) + 1);
  }
  const mean = sum / cnt;
  ground[v] = Math.round((mean + 0.35 * (mx - mean)) * 10);
  let best = 0, bn = -1;
  for (const [l, c] of votes) if (c > bn) { best = l; bn = c; }
  wflag[v] = best;
}
const used = [...Array(nx * nz).keys()].filter(v => !hole(v % nx, (v / nx) | 0));
console.log(`grid ${nx} × ${nz} (${used.length} vertices drawn); water vertices ${used.filter(v => wflag[v]).length}`);

// ---- buildings
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
// The smallest rectangle round a ring (rotating each hull edge to the axis): centre, length ≥ width, angle of the length.
function box(ring) {
  const pts = [];
  for (let k = 0; k < ring.length; k += 2) pts.push([wx(ring[k]), wz(ring[k + 1])]);
  const h = hull(pts);
  if (h.length < 3) return null;
  let best = null;
  for (let k = 0; k < h.length; k++) {
    const a = h[k], b = h[(k + 1) % h.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t);
    let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
    for (const [x, z] of h) { const u = x * c + z * s, w = -x * s + z * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
    const A = (u1 - u0) * (w1 - w0);
    if (!best || A < best.A) {
      const um = (u0 + u1) / 2, wm = (w0 + w1) / 2;
      best = { A, x: um * c - wm * s, z: um * s + wm * c, L: u1 - u0, W: w1 - w0, t };
    }
  }
  if (best.W > best.L) { [best.L, best.W] = [best.W, best.L]; best.t += Math.PI / 2; }
  best.t = ((best.t % Math.PI) + Math.PI) % Math.PI;
  return best;
}
const HOUSE = new Set(["house", "detached", "semidetached_house", "terrace", "bungalow", "residential", "hut", "cabin"]);
const SMALL = new Set(["garage", "garages", "shed", "carport", "roof", "greenhouse", "kiosk", "toilets", "service", "shelter"]);
const FLATS = new Set(["apartments", "dormitory", "hotel"]);
const WORK = new Set(["commercial", "retail", "office", "supermarket", "warehouse", "industrial", "manufacture", "storage_tank", "hangar", "train_station", "transportation", "parking"]);
const CIVIC = new Set(["school", "university", "college", "hospital", "church", "cathedral", "public", "civic", "government", "stadium", "grandstand", "sports_hall", "kindergarten"]);
const num = s => { const m = /^\s*([\d.]+)/.exec(s || ""); return m ? +m[1] : NaN; };
const all = [];
for (const a of areas) {
  const t = a.tags, b = t.building;
  if (!b || b === "no" || b === "construction") continue;
  const r = box(a.outer[0]);
  if (!r || r.L < 2 || r.L > 600) continue;
  if (inTile(r.x, r.z, 3)) continue;                             // the tile draws its own
  if (Math.abs(r.x) > HALF - 50 || Math.abs(r.z) > HALF - 50) continue;
  const area = r.L * r.W;
  let h = num(t.height), lv = num(t["building:levels"]), type;
  if (HOUSE.has(b) || (b === "yes" && area < 260)) type = 0;
  else if (SMALL.has(b)) type = 5;
  else if (FLATS.has(b)) type = 2;
  else if (WORK.has(b)) type = b === "industrial" || b === "warehouse" || b === "manufacture" || b === "hangar" ? 3 : 1;
  else if (CIVIC.has(b)) type = 4;
  else type = area < 400 ? 0 : 1;
  if (!(h > 0)) h = lv > 0 ? lv * 3.2 + (type === 0 ? 1.8 : 1) : [5.6, 7.5, 10, 8, 9, 3][type];
  if (type === 0 && area > 700) type = 1;
  if (h >= 20 && type !== 2) type = 6;                          // towers: offices, or anything that tall
  if (h >= 20 && type === 2) type = 7;                          // residential towers
  // A pitched (hipped) roof on houses and small buildings without a height above two storeys.
  const pitched = (type === 0 || (type === 5 && area > 12) || (type === 4 && h < 12 && area < 1500)) && h < 11;
  const dTile = Math.hypot(Math.max(0, Math.abs(r.x) - XE), Math.max(0, Math.abs(r.z) - ZE));
  all.push({ ...r, h: Math.min(h, 300), type, pitched, dTile });
}
const tall = all.filter(b => b.h >= TALL), low = all.filter(b => b.h < TALL && b.dTile <= LOW_R);
const keep = [...tall, ...low].sort((a, b) => a.x - b.x);
// base: the lowest ground under the footprint (a few points over the box), so none float
for (const b of keep) {
  const c = Math.cos(b.t), s = Math.sin(b.t);
  let lo = Infinity;
  for (const [u, w] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) lo = Math.min(lo, demAt(b.x + u * b.L * c - w * b.W * s, b.z + u * b.L * s + w * b.W * c));
  b.base = lo;
}
console.log(`buildings: ${all.length} outside the tile; kept ${keep.length} (${tall.length} of ${TALL} m and up, ${low.length} lower within ${LOW_R} m)`);
const nb = keep.length;

// ---- the file
const parts = [];
const col = (T, f) => { const a = new T(nb); keep.forEach((b, k) => { a[k] = f(b); }); parts.push(a); };
parts.push(ground, wflag);
col(Int16Array, b => Math.round(b.x * 2)); col(Int16Array, b => Math.round(b.z * 2)); col(Int16Array, b => Math.round(b.base * 10));
col(Uint16Array, b => Math.round(b.L * 10)); col(Uint16Array, b => Math.round(b.W * 10)); col(Uint16Array, b => Math.round(b.h * 10));
col(Uint8Array, b => Math.round(b.t / Math.PI * 256) & 255); col(Uint8Array, b => b.type | (b.pitched ? 16 : 0));
const bytes = Buffer.concat(parts.map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
const blob = zlib.gzipSync(bytes, { level: 9 });
const header = Buffer.from(JSON.stringify({
  version: 1, built: new Date().toISOString().slice(0, 10), half: HALF, nx, nz, nb,
  xs: xs.map(v => Math.round(v * 10) / 10), zs: zs.map(v => Math.round(v * 10) / 10), hole: [XH, ZH],
  near: [-AREA.W / 2 - NEAR_R, -AREA.H / 2 - NEAR_R, AREA.W + 2 * NEAR_R, AREA.H + 2 * NEAR_R],
  crossings: runs, layout: "ground Int16 dm [nz][nx], water Uint8 [nz][nx], then buildings in columns: x, z Int16 0.5 m; base Int16 dm; L, W, h Uint16 0.1 m; angle Uint8 π/256; kind Uint8 (type | 16 pitched)",
  kinds: ["house", "low commercial", "flats", "industrial", "civic", "shed", "tower", "residential tower"],
}));
const len = Buffer.alloc(4); len.writeUInt32LE(header.length);
fs.writeFileSync(new URL("backdrop.bin", OUT), Buffer.concat([Buffer.from("FLBD"), len, header, blob]));
console.log(`backdrop.bin: ${((8 + header.length + blob.length) / 1024).toFixed(0)} KB (grid ${((nx * nz * 3) / 1024).toFixed(0)} KB raw, buildings ${(nb * 14 / 1024).toFixed(0)} KB raw)`);

// ---- colour: the 8 m photo laid out on the grid's lines, area-averaged over each pixel's footprint
const P8 = 3000, M8 = 2 * HALF / P8;
const photo = await sharp({ create: { width: P8, height: P8, channels: 3, background: "#000" }, limitInputPixels: false })
  .composite([{ input: fs.readFileSync(need("photo-8m-north.jpg")), left: 0, top: 0 }, { input: fs.readFileSync(need("photo-8m-south.jpg")), left: 0, top: P8 / 2 }])
  .removeAlpha().raw().toBuffer({ resolveWithObject: true }).then(r => { if (r.info.channels !== 3 || r.info.width !== P8) throw new Error("unexpected photo layout"); return r.data; });
// summed-area table per channel
const SAT = [0, 1, 2].map(ch => { const s = new Float64Array((P8 + 1) * (P8 + 1)); for (let j = 0; j < P8; j++) { let row = 0; for (let i = 0; i < P8; i++) { row += photo[(j * P8 + i) * 3 + ch]; s[(j + 1) * (P8 + 1) + i + 1] = s[j * (P8 + 1) + i + 1] + row; } } return s; });
const boxMean = (s, i0, j0, i1, j1) => (s[j1 * (P8 + 1) + i1] - s[j0 * (P8 + 1) + i1] - s[j1 * (P8 + 1) + i0] + s[j0 * (P8 + 1) + i0]) / ((i1 - i0) * (j1 - j0));
const along = (a, t) => { const f = t * (a.length - 1), k = Math.min(a.length - 2, Math.floor(f)); return a[k] + (a[k + 1] - a[k]) * (f - k); };
// Tones: lifted as photo.mjs does (the scene lights the photo again), a little more colour.
const lift = v => 255 * (1 - (1 - v / 255) ** 1.25);
for (const [name, T, q] of [["backdrop.webp", 1024, 72], ["backdrop-low.webp", 512, 70]]) {
  const out = Buffer.alloc(T * T * 3);
  for (let j = 0; j < T; j++) {
    const za = along(zs, j / T), zb = along(zs, (j + 1) / T);
    const j0 = Math.max(0, Math.min(P8 - 1, Math.floor((za + HALF) / M8))), j1 = Math.max(j0 + 1, Math.min(P8, Math.ceil((zb + HALF) / M8)));
    for (let i = 0; i < T; i++) {
      const xa = along(xs, i / T), xb = along(xs, (i + 1) / T);
      const i0 = Math.max(0, Math.min(P8 - 1, Math.floor((xa + HALF) / M8))), i1 = Math.max(i0 + 1, Math.min(P8, Math.ceil((xb + HALF) / M8)));
      for (let ch = 0; ch < 3; ch++) out[(j * T + i) * 3 + ch] = Math.round(lift(boxMean(SAT[ch], i0, j0, i1, j1)));
    }
  }
  const buf = await sharp(out, { raw: { width: T, height: T, channels: 3 } }).modulate({ saturation: 1.12 }).webp({ quality: q, effort: 6 }).toBuffer();
  fs.writeFileSync(new URL(name, OUT), buf);
  console.log(`${name}: ${T}², ${(buf.length / 1024).toFixed(0)} KB`);
}

// ---- near: within 600 m of the tile the 8 m colour, spread over the grid's 20 m lines, read as a grey smear from
// mid heights. A ring round the tile at 2.5 m (from the 2 m photo), laid out plainly in world metres (the page
// samples it at the fragment's position), the tile itself a flat tone (never drawn: the tile covers it).
{
  const R = NEAR_R, M = 2.5, w = Math.round((AREA.W + 2 * R) / M), h = Math.round((AREA.H + 2 * R) / M);
  const img = await sharp(fs.readFileSync(need("photo-2m-near.jpg"))).removeAlpha().resize(w, h, { kernel: "lanczos3" }).raw().toBuffer();
  const x0 = Math.round(R / M) + 6, x1 = Math.round((R + AREA.W) / M) - 6, y0 = Math.round(R / M) + 6, y1 = Math.round((R + AREA.H) / M) - 6;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = (j * w + i) * 3;
    if (i > x0 && i < x1 && j > y0 && j < y1) img.fill(110, o, o + 3);
    else for (let ch = 0; ch < 3; ch++) img[o + ch] = Math.round(lift(img[o + ch]));
  }
  const buf = await sharp(img, { raw: { width: w, height: h, channels: 3 } }).modulate({ saturation: 1.12 }).webp({ quality: 68, effort: 6 }).toBuffer();
  fs.writeFileSync(new URL("backdrop-near.webp", OUT), buf);
  console.log(`backdrop-near.webp: ${w} × ${h} (${M} m, ${R} m round the tile), ${(buf.length / 1024).toFixed(0)} KB`);
}

// ---- preview: the DEM shaded, water by crossing, buildings kept, at 20 m
{
  const img = Buffer.alloc(N * N * 3);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const p = j * N + i, h = dem[p], e = dem[Math.min(N * N - 1, p + 1)] - dem[Math.max(0, p - N)];
    const g = Math.max(0, Math.min(255, 70 + h * 0.6 + e * 8));
    const l = label[p], c = l === 255 ? [60, 90, 160] : l ? [[30, 140, 220], [220, 80, 40], [40, 200, 90], [200, 40, 200]][(l - 1) % 4] : [g, g, g];
    img.set(c, p * 3);
  }
  for (const b of keep) { const i = Math.round(px(b.x)), j = Math.round(px(b.z)); if (i >= 0 && j >= 0 && i < N && j < N) img.set(b.h >= TALL ? [255, 220, 0] : [200, 120, 90], (j * N + i) * 3); }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = -HALF + (i + 0.5) * PX, z = -HALF + (j + 0.5) * PX; if (inTile(x, z) && !inTile(x, z, -20)) img.set([255, 0, 0], (j * N + i) * 3); }
  fs.writeFileSync(new URL("preview.png", RAW), png(N, N, img));
}
