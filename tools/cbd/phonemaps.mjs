// Half-resolution copies of two of the CBD's 1 m maps, for phones (the low tier), to save their GPU memory: each
// 2000 × 2100 map is 22 MB on the GPU with its mipmaps, a half-size copy 5.6 MB. Run after cbd:landcover and
// cbd:roofphoto (seconds). Uses sharp (installed with wrangler; offline only).
//
//   public/data/cbd/landcover-2m.webp  2 m, RGB, lossless, from landcover.webp (see tools/cbd/landcover.mjs):
//     R (distance to the lawn's edge) and B (the bank) averaged over each 2 × 2 block: both vary smoothly, and the
//     average of a distance field over a block is its value at the block's middle.
//     G is partly codes (the place and bearing of the paving off the lawn), which mustn't be averaged: the most
//     common value in the block (ties to the lowest).
//   public/data/cbd/roofphoto-2m.webp  2 m, RGBA, from roofphoto-low.webp (1 m): averaged (its colours run on
//     under alpha 0, so averages don't darken roofs' edges).
//
// The street layout (streets.webp) stays at 1 m on phones: the painted kerb has to meet the kerb step (world/kerb.js,
// built from the 1 m field on the CPU) at street level.
import sharp from "sharp";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const OUT = new URL("../../public/data/cbd/", import.meta.url);
const file = f => fileURLToPath(new URL(f, OUT));

async function half(name, channels, pick) {
  const { data, info } = await (channels === 4 ? sharp(file(name)).ensureAlpha() : sharp(file(name)).removeAlpha()).raw().toBuffer({ resolveWithObject: true });
  const C = info.channels, W = info.width, H = info.height, w = W >> 1, h = H >> 1, out = Buffer.alloc(w * h * channels);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = [((2 * y) * W + 2 * x) * C, ((2 * y) * W + 2 * x + 1) * C, ((2 * y + 1) * W + 2 * x) * C, ((2 * y + 1) * W + 2 * x + 1) * C];
    for (let c = 0; c < channels; c++) out[(y * w + x) * channels + c] = pick(c, k.map(o => data[o + c]));
  }
  return { out, w, h, from: [W, H] };
}
const mean = v => Math.round((v[0] + v[1] + v[2] + v[3]) / 4);
function mode(v) {
  let best = v[0], n = 0;
  for (const a of v) { const m = v.filter(b => b === a).length; if (m > n || (m === n && a < best)) { best = a; n = m; } }
  return best;
}

const lc = await half("landcover.webp", 3, (c, v) => c === 1 ? mode(v) : mean(v));
await sharp(lc.out, { raw: { width: lc.w, height: lc.h, channels: 3 } }).webp({ lossless: true, effort: 6, exact: true }).toFile(file("landcover-2m.webp"));
const rp = await half("roofphoto-low.webp", 4, (c, v) => mean(v));
await sharp(rp.out, { raw: { width: rp.w, height: rp.h, channels: 4 } }).webp({ quality: 70, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(file("roofphoto-2m.webp"));
for (const f of ["landcover-2m.webp", "roofphoto-2m.webp"]) console.log(`${f}: ${(fs.statSync(file(f)).size / 1024).toFixed(0)} KB`);
