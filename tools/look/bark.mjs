// The bark on tree trunks near the viewer (src/world/bark.js): node tools/look/bark.mjs packs a photographed bark in
// data-raw/materials/ (Poly Haven's bark_platanus, CC0) into public/data/look/bark.avif: the surface's slope in R and G
// (OpenGL normals' x and y), how light it is against its own average in B (127.5 × √ratio). Slow changes of tone across
// the photo are taken out first, so the tile doesn't show round a trunk. The colour comes from the tree, not the photo.
import sharp from "sharp";
const SIZE = 512, src = "data-raw/materials/bark_platanus_", lin = v => (v / 255) ** 2.2;
const px = async (f, blur) => { let s = sharp(src + f).resize(SIZE, SIZE); if (blur) s = s.blur(blur); return s.removeAlpha().toColourspace("srgb").raw().toBuffer(); };
const [d, slow, n] = await Promise.all([px("diff_1k.jpg"), px("diff_1k.jpg", 60), px("nor_gl_1k.jpg")]);
const out = Buffer.alloc(SIZE * SIZE * 3), lum = (b, i) => 0.3 * lin(b[i]) + 0.6 * lin(b[i + 1]) + 0.1 * lin(b[i + 2]);
for (let i = 0; i < out.length; i += 3) { out[i] = n[i]; out[i + 1] = n[i + 1]; out[i + 2] = Math.min(255, Math.round(127.5 * Math.sqrt(lum(d, i) / lum(slow, i)))); }
const r = await sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } }).avif({ quality: 55, chromaSubsampling: "4:4:4", effort: 5 }).toFile("public/data/look/bark.avif");
console.log("bark.avif", (r.size / 1024) | 0, "KB");
