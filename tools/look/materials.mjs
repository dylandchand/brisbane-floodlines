// Street materials for the look round one block (src/look/): npm run look:materials packs the photographed materials in
// data-raw/materials/ (Poly Haven, CC0: <name>_{diff,nor_gl,rough}_1k.jpg) into public/data/look/, two AVIFs each:
//   <name>-c.avif  colour as a ratio to the material's own average (127.5 × √ratio), so a wall keeps its building's colour
//   <name>-n.avif  the surface's slope in R and G (OpenGL normals' x and y), roughness in B
// AVIF at full chroma: WebP and JPEG halve the resolution of the second and third channels, which ruins normals.
import sharp from "sharp"; import fs from "node:fs";
const NAMES = ["asphalt_02", "brushed_concrete", "concrete_wall_008", "red_brick_03", "painted_plaster_wall", "white_sandstone_bricks"];
const SIZE = 1024, src = "data-raw/materials/", out = "public/data/look/";
const raw = async (f, ch) => { const s = sharp(src + f).resize(SIZE, SIZE); return (ch === 1 ? s.greyscale() : s.removeAlpha().toColourspace("srgb")).raw().toBuffer(); };
const lin = Float64Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2);
fs.mkdirSync(out, { recursive: true });
await Promise.all(NAMES.map(async n => {
  const [d, m, r] = await Promise.all([raw(`${n}_diff_1k.jpg`, 3), raw(`${n}_nor_gl_1k.jpg`, 3), raw(`${n}_rough_1k.jpg`, 1)]);
  const px = SIZE * SIZE, mean = [0, 0, 0], c = Buffer.alloc(px * 3), s = Buffer.alloc(px * 3), step = r.length / px;
  for (let i = 0; i < px; i++) for (let k = 0; k < 3; k++) mean[k] += lin[d[i * 3 + k]] / px;
  for (let i = 0; i < px; i++) {
    for (let k = 0; k < 3; k++) c[i * 3 + k] = Math.min(255, Math.round(127.5 * Math.sqrt(lin[d[i * 3 + k]] / mean[k])));
    s[i * 3] = m[i * 3]; s[i * 3 + 1] = m[i * 3 + 1]; s[i * 3 + 2] = r[i * step];
  }
  const w = (b, f, quality) => sharp(b, { raw: { width: SIZE, height: SIZE, channels: 3 } }).avif({ quality, chromaSubsampling: "4:4:4", effort: 5 }).toFile(out + f);
  const [a, b] = await Promise.all([w(c, `${n}-c.avif`, 50), w(s, `${n}-n.avif`, 50)]);
  console.log(n, (a.size / 1024 | 0) + " KB colour", (b.size / 1024 | 0) + " KB surface");
}));
