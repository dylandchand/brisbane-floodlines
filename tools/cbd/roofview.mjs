// Look at the LiDAR roof surface of buildings by eye: a hillshaded crop per building with its footprint, to
// calibrate the roof shapes (development aid). node tools/cbd/roofview.mjs OUTDIR index [index …]
import fs from "fs";
import sharp from "sharp";
import { W1, H1, RAW, OUT } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";
const roof = new Float32Array(fs.readFileSync(new URL("roofs-1m.bin", RAW)).buffer.slice(0));
const list = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
const [dir, ...ids] = process.argv.slice(2);
for (const id of ids.map(Number)) {
  const b = list[id]; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const r of b.rings) for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); }
  x0 = Math.max(1, Math.floor(x0 - 6)); y0 = Math.max(1, Math.floor(y0 - 6)); x1 = Math.min(W1 - 2, Math.ceil(x1 + 6)); y1 = Math.min(H1 - 2, Math.ceil(y1 + 6));
  const w = x1 - x0, h = y1 - y0, S = Math.max(2, Math.min(8, Math.floor(600 / Math.max(w, h))));
  const inside = new Set(); fillRings(b.rings, W1, H1, 1, (x, y) => inside.add(y * W1 + x));
  const zs = []; for (const c of inside) if (roof[c] === roof[c]) zs.push(roof[c]); zs.sort((a, c) => a - c);
  const lo = zs[Math.floor(zs.length * 0.02)] ?? 0, hi = zs[Math.floor(zs.length * 0.98)] ?? 1;
  const img = Buffer.alloc(w * h * S * S * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = (y + y0) * W1 + x + x0, z = roof[c];
    let R = 30, G = 30, B = 60;
    if (z === z) {
      const zx = (roof[c + 1] === roof[c + 1] ? roof[c + 1] : z) - (roof[c - 1] === roof[c - 1] ? roof[c - 1] : z);
      const zy = (roof[c + W1] === roof[c + W1] ? roof[c + W1] : z) - (roof[c - W1] === roof[c - W1] ? roof[c - W1] : z);
      const nx = -zx / 2, ny = -zy / 2, nl = Math.hypot(nx, ny, 1), sh = Math.max(0, (-0.5 * nx + 0.5 * ny + 0.7) / nl / 0.99);
      const t = Math.min(1, Math.max(0, (z - lo) / (hi - lo || 1)));
      R = 255 * sh * (0.4 + 0.6 * t); G = 255 * sh * (0.5 + 0.3 * (1 - t)); B = 255 * sh * (0.9 - 0.5 * t);
    }
    if (inside.has(c) && (!inside.has(c - 1) || !inside.has(c + 1) || !inside.has(c - W1) || !inside.has(c + W1))) { R = 255; G = 0; B = 140; }
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const o = ((y * S + j) * w * S + x * S + i) * 3; img[o] = R; img[o + 1] = G; img[o + 2] = B; }
  }
  const name = `${id}-${(b.name || "unnamed").replace(/[^a-z0-9]+/gi, "_")}`;
  await sharp(img, { raw: { width: w * S, height: h * S, channels: 3 } }).png().toFile(`${dir}/${name}.png`);
  console.log(name, `${w}×${h} m`, `roof ${lo.toFixed(1)}–${hi.toFixed(1)} m AHD, base ${b.base.toFixed(1)}, h ${b.h}`);
}
