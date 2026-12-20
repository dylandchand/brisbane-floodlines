// Reads the State's 2022 aerial photo (data-raw/cbd/photo/, from `npm run cbd:fetch photo`) as a survey and
// writes what it finds, for drawing only (the model never sees it):
//   public/data/cbd/survey.json  trees: [x, y, crown radius, r, g, b] in local metres (x east, y south from the
//                                tile's NW corner), one per crown found; roofs: per buildings.json index, the
//                                roof's colour as "#rrggbb", or null where the photo can't tell
//   data-raw/cbd/surface.webp ground classes at 1 m, RGBA: R lawn, G ground under tree canopy, B asphalt,
//                                A 255 where the photo could be read (unread: shadow, buildings, river)
//   data-raw/cbd/survey-preview.png  the classes and crowns drawn over the photo, to check by eye
// Photo: Queensland Digital Orthophoto, Brisbane CBD 2022, © State of Queensland, CC BY-NC 4.0.
//
// Rules, at 0.5 m pixels:
//   - vegetation: excess green (2G − R − B) / (R + G + B) above 0.05;
//   - canopy rather than lawn: rough (brightness spread over a 3.5 m window above 13) or dark (below 80);
//     specks under 4 m² dropped; crowns start at local peaks of depth (distance to the canopy edge, at least
//     1.5 m), picked greedily from the deepest, and no crown centre may sit inside another crown;
//   - shadow: brightness under 50 and not vegetation; left unread so the page falls back to the street map;
//   - asphalt: grey (channel spread under 20) and darker than 120; anything else read is paving;
//   - roofs: the median colour inside each footprint, shrunk by 1 m, over unshadowed pixels; towers of 60 m or
//     more are skipped, because they lean in the photo and their footprint shows street and wall.
import fs from "fs";
import sharp from "sharp";
import { AREA } from "./area.mjs";
import { fillRings } from "./raster.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const P = 0.5, W = AREA.W / P, H = AREA.H / P, N = W * H;           // 4000 × 4200
const SQ = 500, PX = 2000;

// ---- Photo at 0.5 m ----
const rows = Math.ceil(AREA.H / SQ), cols = Math.ceil(AREA.W / SQ), tiles = [];
for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
  const f = new URL(`photo/r${r}c${c}.jpg`, RAW);
  if (!fs.existsSync(f)) throw new Error(`missing ${f.pathname}: run npm run cbd:fetch photo`);
  tiles.push({ input: fs.readFileSync(f), left: c * PX, top: r * PX });
}
const big = await sharp({ create: { width: cols * PX, height: rows * PX, channels: 3, background: "#000" }, limitInputPixels: false })
  .composite(tiles).raw().toBuffer({ resolveWithObject: true });
const img = await sharp(big.data, { raw: big.info, limitInputPixels: false })
  .extract({ left: 0, top: 0, width: AREA.W * 4, height: AREA.H * 4 }).resize(W, H, { kernel: "lanczos3" }).removeAlpha().raw().toBuffer();
console.log(`photo read at ${P} m: ${W} × ${H}`);

// ---- Masks: buildings (all solid outlines and parts), river (model cells) ----
const buildings = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
const blocked = new Uint8Array(N);
for (const b of buildings) if (!b.open) fillRings(b.rings, W, H, P, (i, j) => { blocked[j * W + i] = 1; });
const grid = fs.readFileSync(new URL("grid.bin", OUT)), GX = AREA.W / AREA.DX, GY = AREA.H / AREA.DX;
const kind = grid.subarray(GX * GY * 2, GX * GY * 3);
const river = new Uint8Array(N);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (kind[Math.floor(j * P / AREA.DX) * GX + Math.floor(i * P / AREA.DX)] === 1) river[j * W + i] = 1;

// ---- Per-pixel measures ----
const L = new Float32Array(N), exg = new Float32Array(N), spread = new Uint8Array(N);
for (let p = 0; p < N; p++) {
  const r = img[p * 3], g = img[p * 3 + 1], b = img[p * 3 + 2];
  L[p] = 0.3 * r + 0.59 * g + 0.11 * b;
  exg[p] = (2 * g - r - b) / (r + g + b + 1);
  spread[p] = Math.max(r, g, b) - Math.min(r, g, b);
}
// Brightness spread over a 7 × 7 window (3.5 m), from summed-area tables.
const S1 = new Float64Array((W + 1) * (H + 1)), S2 = new Float64Array((W + 1) * (H + 1));
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const a = (j + 1) * (W + 1) + i + 1, v = L[j * W + i];
  S1[a] = v + S1[a - 1] + S1[a - W - 1] - S1[a - W - 2];
  S2[a] = v * v + S2[a - 1] + S2[a - W - 1] - S2[a - W - 2];
}
const R7 = 3, rough = new Float32Array(N);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const x0 = Math.max(0, i - R7), x1 = Math.min(W, i + R7 + 1), y0 = Math.max(0, j - R7), y1 = Math.min(H, j + R7 + 1);
  const n = (x1 - x0) * (y1 - y0), A = (y, x) => y * (W + 1) + x;
  const s = S1[A(y1, x1)] - S1[A(y0, x1)] - S1[A(y1, x0)] + S1[A(y0, x0)];
  const s2 = S2[A(y1, x1)] - S2[A(y0, x1)] - S2[A(y1, x0)] + S2[A(y0, x0)];
  rough[j * W + i] = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
}

// ---- Classes: 0 unread, 1 lawn, 2 canopy, 3 asphalt, 4 paving ----
const cls = new Uint8Array(N);
for (let p = 0; p < N; p++) {
  if (blocked[p] || river[p]) continue;
  const veg = exg[p] > 0.05 && img[p * 3 + 1] > 35;
  if (veg) cls[p] = rough[p] > 13 || L[p] < 80 ? 2 : 1;
  else if (L[p] < 50) cls[p] = 0;
  else cls[p] = spread[p] < 20 && L[p] < 120 ? 3 : 4;
}
// Drop canopy specks under 4 m² (16 px): they become lawn.
{
  const seen = new Uint8Array(N), stack = [];
  for (let p0 = 0; p0 < N; p0++) {
    if (cls[p0] !== 2 || seen[p0]) continue;
    const comp = [p0]; seen[p0] = 1; stack.push(p0);
    while (stack.length) {
      const p = stack.pop(), i = p % W;
      for (const q of [p - 1, p + 1, p - W, p + W]) {
        if (q < 0 || q >= N || (q === p - 1 && i === 0) || (q === p + 1 && i === W - 1)) continue;
        if (cls[q] === 2 && !seen[q]) { seen[q] = 1; comp.push(q); stack.push(q); }
      }
    }
    if (comp.length < 16) for (const p of comp) cls[p] = 1;
  }
}

// ---- Crowns: distance to the canopy edge (two-pass chamfer, px), then greedy picks from the deepest ----
// Canopy for crown-finding only: closed by 1.5 m (dilate then erode, 7 × 7), so the shade between leaves and
// branches doesn't split one big tree into several small ones. Buildings and river stay out.
function box(src, rad, keep) {                         // separable 0/1 max (keep = 1) or min (keep = 0) filter
  const tmp = new Uint8Array(N), out = new Uint8Array(N);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let v = 1 - keep;
    for (let d = -rad; d <= rad && v !== keep; d++) { const x = i + d; if (x >= 0 && x < W && src[j * W + x] === keep) v = keep; }
    tmp[j * W + i] = v;
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let v = 1 - keep;
    for (let d = -rad; d <= rad && v !== keep; d++) { const y = j + d; if (y >= 0 && y < H && tmp[y * W + i] === keep) v = keep; }
    out[j * W + i] = v;
  }
  return out;
}
const can0 = new Uint8Array(N);
for (let p = 0; p < N; p++) can0[p] = cls[p] === 2 ? 1 : 0;
const canopy = box(box(can0, 3, 1), 3, 0);
for (let p = 0; p < N; p++) if (blocked[p] || river[p]) canopy[p] = 0;
const dist = new Float32Array(N);
for (let p = 0; p < N; p++) dist[p] = canopy[p] ? 1e9 : 0;
const D1 = 1, D2 = Math.SQRT2;
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const p = j * W + i; if (!dist[p]) continue;
  let d = dist[p];
  if (i > 0) d = Math.min(d, dist[p - 1] + D1);
  if (j > 0) { d = Math.min(d, dist[p - W] + D1); if (i > 0) d = Math.min(d, dist[p - W - 1] + D2); if (i < W - 1) d = Math.min(d, dist[p - W + 1] + D2); }
  dist[p] = d;
}
for (let j = H - 1; j >= 0; j--) for (let i = W - 1; i >= 0; i--) {
  const p = j * W + i; if (!dist[p]) continue;
  let d = dist[p];
  if (i < W - 1) d = Math.min(d, dist[p + 1] + D1);
  if (j < H - 1) { d = Math.min(d, dist[p + W] + D1); if (i < W - 1) d = Math.min(d, dist[p + W + 1] + D2); if (i > 0) d = Math.min(d, dist[p + W - 1] + D2); }
  dist[p] = d;
}
const cand = [];
for (let p = W; p < N - W; p++) {                                   // local peaks of depth, at least 1.5 m in
  const d = dist[p];
  if (d < 3 || d < dist[p - 1] || d < dist[p + 1] || d < dist[p - W] || d < dist[p + W] || d < dist[p - W - 1] || d < dist[p - W + 1] || d < dist[p + W - 1] || d < dist[p + W + 1]) continue;
  cand.push(p);
}
cand.sort((a, b) => dist[b] - dist[a]);
console.log(`canopy pixels 2 px or more from the edge: ${cand.length}, deepest ${dist[cand[0]]}`);
const trees = [], claim = new Map(), CELL = 20;                     // spatial hash of crowns, 20 m buckets
const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
for (const p of cand) {
  const x = (p % W + 0.5) * P, y = (Math.floor(p / W) + 0.5) * P;
  const rad = Math.min(10, Math.max(1.6, dist[p] * P * 1.25));    // crowns overlap, so wider than the inscribed circle
  let ok = true;
  for (let a = -1; a <= 1 && ok; a++) for (let b = -1; b <= 1 && ok; b++) for (const t of claim.get(`${Math.floor(x / CELL) + a},${Math.floor(y / CELL) + b}`) || [])
    if ((t[0] - x) ** 2 + (t[1] - y) ** 2 < Math.max(t[2], rad) ** 2) { ok = false; break; }
  if (!ok) continue;
  // Crown colour: mean over a disc of half the radius.
  let r = 0, g = 0, bl = 0, n = 0;
  const pr = Math.max(1, Math.round(rad / P / 2)), ci = p % W, cj = Math.floor(p / W);
  for (let dj = -pr; dj <= pr; dj++) for (let di = -pr; di <= pr; di++) {
    const q = (cj + dj) * W + ci + di;
    if (di * di + dj * dj > pr * pr || q < 0 || q >= N || exg[q] <= 0.05) continue;
    r += img[q * 3]; g += img[q * 3 + 1]; bl += img[q * 3 + 2]; n++;
  }
  if (!n) { n = 1; r = 70; g = 95; bl = 55; }
  const t = [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(rad * 10) / 10, Math.round(r / n), Math.round(g / n), Math.round(bl / n)];
  trees.push(t);
  const k = key(x, y); if (!claim.has(k)) claim.set(k, []); claim.get(k).push(t);
}

// ---- Roof colours ----
const hex = (r, g, b) => "#" + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
const median = a => { a.sort((x, y) => x - y); return a[a.length >> 1]; };
const roofs = buildings.map(b => {
  if (b.open || b.h >= 60) return null;
  const inside = new Set();
  fillRings(b.rings, W, H, P, (i, j) => inside.add(j * W + i));
  const R = [], G = [], B = [];
  for (const p of inside) {
    if (!inside.has(p - 2) || !inside.has(p + 2) || !inside.has(p - 2 * W) || !inside.has(p + 2 * W)) continue;   // 1 m in from the edge
    if (L[p] < 45) continue;
    R.push(img[p * 3]); G.push(img[p * 3 + 1]); B.push(img[p * 3 + 2]);
  }
  return R.length < 8 ? null : hex(median(R), median(G), median(B));
});

// ---- Outputs ----
const S = 2, SW = W / S, SH = H / S, surf = Buffer.alloc(SW * SH * 4);           // 1 m: share of each class in 2 × 2
for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
  const n = [0, 0, 0, 0, 0];
  for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) n[cls[(j * S + b) * W + i * S + a]]++;
  const read = 4 - n[0], o = (j * SW + i) * 4;
  if (!read) continue;
  surf[o] = Math.round(255 * n[1] / read); surf[o + 1] = Math.round(255 * n[2] / read); surf[o + 2] = Math.round(255 * n[3] / read);
  surf[o + 3] = Math.round(255 * read / 4);
}
await sharp(surf, { raw: { width: SW, height: SH, channels: 4 } }).webp({ lossless: true, effort: 6, exact: true }).toFile(new URL("surface.webp", RAW).pathname.slice(1));
fs.writeFileSync(new URL("survey.json", OUT), JSON.stringify({ source: "Queensland Digital Orthophoto, Brisbane CBD 2022, © State of Queensland, CC BY-NC 4.0", trees, roofs }));

// Preview at 1 m: classes tinted over the photo, crowns as rings.
const pv = Buffer.alloc(SW * SH * 3), TINT = [null, [120, 200, 90], [20, 90, 30], [40, 40, 50], [230, 220, 200]];
for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
  const p = j * S * W + i * S, o = (j * SW + i) * 3, t = TINT[cls[p]];
  for (let c = 0; c < 3; c++) pv[o + c] = t ? Math.round(img[p * 3 + c] * 0.45 + t[c] * 0.55) : Math.round(img[p * 3 + c] * 0.35);
}
for (const [x, y, r] of trees) for (let a = 0; a < 40; a++) {
  const i = Math.round(x + Math.cos(a / 40 * 2 * Math.PI) * r), j = Math.round(y + Math.sin(a / 40 * 2 * Math.PI) * r);
  if (i >= 0 && j >= 0 && i < SW && j < SH) pv.set([255, 60, 160], (j * SW + i) * 3);
}
await sharp(pv, { raw: { width: SW, height: SH, channels: 3 } }).png().toFile(new URL("survey-preview.png", RAW).pathname.slice(1));

const share = k => (cls.reduce((s, v) => s + (v === k), 0) * P * P / 1e4).toFixed(1);
console.log(`ground (ha): lawn ${share(1)}, canopy ${share(2)}, asphalt ${share(3)}, paving ${share(4)}, unread ${share(0)}`);
console.log(`trees: ${trees.length}; roofs coloured: ${roofs.filter(Boolean).length} of ${buildings.length}`);
for (const f of [new URL("survey.json", OUT), new URL("surface.webp", RAW)]) console.log(`${f.pathname.split("/").pop()}: ${(fs.statSync(f).size / 1024).toFixed(0)} KB`);
