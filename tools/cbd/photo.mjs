// Bakes the aerial photo squares (data-raw/cbd/photo/, from `npm run cbd:fetch photo`) into the page's ground
// texture: public/data/cbd/photo.webp at 0.5 m a pixel (4000 × 4200, the tile's exact box, north up) and
// photo-low.webp at 1 m for phones. Uses sharp (installed with wrangler; offline only, never in the page).
// Photo: the State's 2022 Brisbane CBD capture, CC BY-NC 4.0, © State of Queensland.
import fs from "fs";
import sharp from "sharp";
import { AREA } from "./area.mjs";

const RAW = new URL("../../data-raw/cbd/photo/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const SQ = 500, PX = 2000, M = PX / SQ;                 // squares of 500 m at 4 px a metre
const rows = Math.ceil(AREA.H / SQ), cols = Math.ceil(AREA.W / SQ);
const tiles = [];
for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
  const f = new URL(`r${r}c${c}.jpg`, RAW);
  if (!fs.existsSync(f)) throw new Error(`missing ${f.pathname}: run npm run cbd:fetch photo`);
  tiles.push({ input: fs.readFileSync(f), left: c * PX, top: r * PX });
}
// A photo already holds sunlight and shadow, and the scene lights it again (and adds its own shadows), so as a
// surface colour it reads dark: land averages about 0.45 against 0.72 for the old paving. Lift mid-tones and
// shadows with c' = 1 - (1 - c)^1.5 (0.45 -> 0.59, 0.1 -> 0.15, 0.9 -> 0.97), per channel, before resizing.
const LUT = new Uint8Array(256);
for (let v = 0; v < 256; v++) LUT[v] = Math.round(255 * (1 - (1 - v / 255) ** 1.5));
const full = await sharp({ create: { width: cols * PX, height: rows * PX, channels: 3, background: "#000" }, limitInputPixels: false })
  .composite(tiles).raw().toBuffer({ resolveWithObject: true });
for (let k = 0; k < full.data.length; k++) full.data[k] = LUT[full.data[k]];
const crop = () => sharp(full.data, { raw: full.info, limitInputPixels: false }).extract({ left: 0, top: 0, width: AREA.W * M, height: AREA.H * M });
for (const [name, mpp, q] of [["photo.webp", 0.5, 78], ["photo-low.webp", 1, 74]]) {
  const w = Math.round(AREA.W / mpp), h = Math.round(AREA.H / mpp);
  const buf = await crop().resize(w, h, { kernel: "lanczos3" }).modulate({ saturation: 1.1 }).webp({ quality: q, effort: 6 }).toBuffer();
  fs.writeFileSync(new URL(name, OUT), buf);
  console.log(`${name}: ${w} × ${h}, ${(buf.length / 1e6).toFixed(2)} MB`);
}
