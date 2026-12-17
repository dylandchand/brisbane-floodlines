// Link preview image (public/og.jpg, 1200 × 630) for chats and social media: a still of the CBD's skyline over the river,
// with the title over the water. The still is captured from the page, not rendered here:
//   1. npm run dev, open ?prof&drive#flood=2022&at=2022-02-28T09:10&council=0 at a 1200 × 630 viewport (the 2022 peak);
//   2. once it has landed, turn off "Weather of the day" and tilt-shift in Settings (a sunny, sharp overview), and set
//      the camera at (−760, 330, 640) looking at (20, 30, −260) (from over South Bank, low enough that the towers stand
//      against the sky, with the river and its bridges in front and the Story Bridge beyond);
//   3. set the renderer's pixel ratio to 2 and save the canvas as PNG (canvas.toBlob inside a requestAnimationFrame
//      callback, so the frame is still there; POST the bytes as an ArrayBuffer to a local receiver);
//   4. node tools/og.mjs <still.png>
// The HTML panels aren't part of the canvas, so the still is the scene alone.
import sharp from "sharp";
import { fileURLToPath } from "url";

const src = process.argv[2];
if (!src) { console.log("usage: node tools/og.mjs <still.png>"); process.exit(2); }
const out = fileURLToPath(new URL("../public/og.jpg", import.meta.url));
const W = 1200, H = 630;

const F = `font-family="Overpass, 'Segoe UI', Arial, sans-serif" fill="#13242e"`;
// A card like the page's brand card, bottom left over the river, so the skyline stays clear.
const title = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs><filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#13242e" flood-opacity="0.22"/></filter></defs>
  <rect x="28" y="476" width="452" height="128" rx="12" fill="#fbfbf2" fill-opacity="0.96" filter="url(#s)"/>
  <text x="50" y="526" ${F} font-weight="800" font-size="40">Brisbane Floodlines</text>
  <text x="51" y="558" ${F} font-weight="600" font-size="19">The 2022, 2011 and 1974 floods in 3D</text>
  <text x="51" y="584" ${F} font-size="16" fill-opacity="0.8">Brisbane, Australia · replay them and walk the streets</text>
</svg>`;

// Trim 4% off the sides and the top, where a sliver of plinth or sky can show in the corners.
const { width: sw, height: sh } = await sharp(src).metadata();
const cw = Math.round(sw * 0.92), ch = Math.round(cw * H / W);
await sharp(src).extract({ left: Math.round((sw - cw) / 2), top: Math.min(Math.round(sw * 0.04), sh - ch), width: cw, height: ch })
  .resize(W, H, { fit: "cover" })
  .composite([{ input: Buffer.from(title) }])
  .jpeg({ quality: 84, mozjpeg: true }).toFile(out);
console.log("wrote", out);
