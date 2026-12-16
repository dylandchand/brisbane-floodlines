// The 2022 aerial photo at 0.25 m on the CPU, and where each building's roof lies in it. Shared by walls.mjs (wall
// colours) and roofphoto.mjs (the photo on the roofs). Photo: the State's 2022 Brisbane CBD capture, CC BY-NC 4.0,
// © State of Queensland. Offline only (sharp), never in the page.
//
// The photo is orthorectified to the ground, not to roofs, so a tall building's roof lies shifted away from the
// camera (relief displacement), by an amount in proportion to its height. The mosaic takes buildings from different
// frames, so the shift isn't the same from one building to the next: it is found per building by sliding the outline
// to where its edges match the photo's edges best (displacement()), and trusted when that match stands 2.5 times or
// more over the median one (`conf`).
import fs from "fs";
import sharp from "sharp";
import { AREA } from "./area.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url);
export const PX = 4, WP = AREA.W * PX, HP = AREA.H * PX;   // 0.25 m pixels, row 0 north
const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN;

// Each outer edge of each drawn piece, with its outward normal (local metres, x east, y south).
export function wallsOf(b) {
  const out = [];
  for (const r of b.rings.slice(0, b.n || 1)) {
    const n = r.length / 2; let a = 0;
    for (let e = 0; e < n; e++) a += r[2 * e] * r[2 * ((e + 1) % n) + 1] - r[2 * ((e + 1) % n)] * r[2 * e + 1];
    const sg = a > 0 ? 1 : -1;
    for (let e = 0; e < n; e++) {
      const ax = r[2 * e], ay = r[2 * e + 1], bx = r[2 * ((e + 1) % n)], by = r[2 * ((e + 1) % n) + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 0.3) continue;
      out.push({ ax, ay, bx, by, L, nx: sg * (by - ay) / L, ny: -sg * (bx - ax) / L });
    }
  }
  return out;
}

// The photo as RGB bytes, 8000 × 8400 (data-raw/cbd/photo-025.raw, made from the 500 m squares of
// `npm run cbd:fetch photo` the first time).
export async function photoRGB() {
  const cache = new URL("photo-025.raw", RAW);
  if (fs.existsSync(cache) && fs.statSync(cache).size === WP * HP * 3) return fs.readFileSync(cache);
  const tiles = [], rows = Math.ceil(AREA.H / 500), cols = Math.ceil(AREA.W / 500);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const f = new URL(`photo/r${r}c${c}.jpg`, RAW);
    if (!fs.existsSync(f)) { console.log(`missing ${f.pathname}: run npm run cbd:fetch photo`); process.exit(2); }
    tiles.push({ input: fs.readFileSync(f), left: c * 2000, top: r * 2000 });
  }
  const big = await sharp({ create: { width: cols * 2000, height: rows * 2000, channels: 3, background: "#000" }, limitInputPixels: false }).composite(tiles).raw().toBuffer({ resolveWithObject: true });
  const rgb = await sharp(big.data, { raw: big.info, limitInputPixels: false }).extract({ left: 0, top: 0, width: WP, height: HP }).removeAlpha().raw().toBuffer();
  fs.writeFileSync(cache, rgb);
  return rgb;
}

// Luminance at 0.5 m (lum), a pixel's colour at 0.25 m (pix), and the roof shift of a building (displacement).
export function photoTools(rgb) {
  const W2 = AREA.W * 2, H2 = AREA.H * 2, L2 = new Float32Array(W2 * H2);
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    let s = 0; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const p = ((2 * y + j) * WP + 2 * x + i) * 3; s += 0.3 * rgb[p] + 0.59 * rgb[p + 1] + 0.11 * rgb[p + 2]; }
    L2[y * W2 + x] = s / 4;
  }
  const lum = (x, y) => { const i = Math.round(x * 2), j = Math.round(y * 2); return i < 1 || j < 1 || i >= W2 - 1 || j >= H2 - 1 ? NaN : L2[j * W2 + i]; };
  const pix = (x, y) => { const i = Math.floor(x * PX), j = Math.floor(y * PX); if (i < 0 || j < 0 || i >= WP || j >= HP) return null; const p = (j * WP + i) * 3; return [rgb[p], rgb[p + 1], rgb[p + 2]]; };
  function samples(b) {
    const out = [];
    for (const w of wallsOf(b)) for (let s = 0.25; s < w.L; s += 0.5) out.push([w.ax + (w.bx - w.ax) * s / w.L, w.ay + (w.by - w.ay) * s / w.L, w.nx, w.ny]);
    return out;
  }
  function edgeScore(S, dx, dy) {
    let s = 0, m = 0;
    for (const [x, y, nx, ny] of S) { const a = lum(x + dx + nx * 0.75, y + dy + ny * 0.75), c = lum(x + dx - nx * 0.75, y + dy - ny * 0.75); if (a === a && c === c) { s += Math.abs(a - c); m++; } }
    return m > S.length * 0.6 ? s / m : 0;
  }
  // The shift (local metres) that moves the outline onto the roof's edges in the photo: a search on a 2 m grid within
  // 0.45 of the building's height (at most 90 m), then 0.5 and 0.25 m about the best. conf: its edge score over the
  // median score of the coarse search.
  function displacement(b) {
    const S = samples(b), R = Math.min(90, 0.45 * b.h);
    let best = [0, 0, 0]; const all = [];
    for (const step of [2, 0.5, 0.25]) {
      const [cx, cy] = step === 2 ? [0, 0] : [best[0], best[1]], span = step === 2 ? R : step * 6;
      for (let dy = cy - span; dy <= cy + span; dy += step) for (let dx = cx - span; dx <= cx + span; dx += step) {
        if (Math.hypot(dx, dy) > R || Math.hypot(dx, dy) < 2) continue;
        const s = edgeScore(S, dx, dy); if (step === 2) all.push(s);
        if (s > best[2]) best = [dx, dy, s];
      }
    }
    all.sort((a, c) => a - c);
    return { dx: best[0], dy: best[1], conf: best[2] / (q(all, 0.5) || 1) };
  }
  return { lum, pix, displacement, edgeScore, samples };
}
