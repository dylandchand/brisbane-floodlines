// Link preview image (public/og.jpg, 1200 × 630) for chats and social media: a still of the scene with the title
// over the sky. The still is captured from the page, not rendered here:
//   1. npm run dev, open #flood=2022&at=2022-02-28T09:10&council=0 at a 1200 × 630 viewport (simple view, at the peak);
//   2. once it has landed, set the renderer's pixel ratio to 2 and save the canvas as PNG (canvas.toBlob inside a
//      requestAnimationFrame callback, so the frame is still there);
//   3. node tools/og.mjs <still.png>
// The HTML panels aren't part of the canvas, so the still is the scene alone.
import sharp from "sharp";
import { fileURLToPath } from "url";

const src = process.argv[2];
if (!src) { console.log("usage: node tools/og.mjs <still.png>"); process.exit(2); }
const out = fileURLToPath(new URL("../public/og.jpg", import.meta.url));
const W = 1200, H = 630;

const F = `font-family="Overpass, 'Segoe UI', Arial, sans-serif" fill="#13242e"`;
// A card like the page's brand card, so the text never sits on busy scenery.
const title = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs><filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#13242e" flood-opacity="0.25"/></filter></defs>
  <rect x="32" y="30" width="606" height="178" rx="12" fill="#fbfbf2" fill-opacity="0.95" filter="url(#s)"/>
  <text x="56" y="92" ${F} font-weight="800" font-size="50">Brisbane Floodlines</text>
  <text x="58" y="132" ${F} font-weight="600" font-size="23">Where the river reached in 2022, 2011 and 1974,</text>
  <text x="58" y="161" ${F} font-weight="600" font-size="23">in a flood model you can play and walk through</text>
  <rect x="58" y="180" width="20" height="9" rx="2" fill="#d6127e"/>
  <text x="86" y="189" ${F} font-size="17" fill-opacity="0.8">Pink roofs: water at the door at the 2022 peak</text>
</svg>`;

await sharp(src).resize(W, H, { fit: "cover" })
  .composite([{ input: Buffer.from(title) }])
  .jpeg({ quality: 84, mozjpeg: true }).toFile(out);
console.log("wrote", out);
