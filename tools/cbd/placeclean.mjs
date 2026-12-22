// Clean the paving codes in landcover.webp's G channel: stray specks of one paving among another.
//   node tools/cbd/placeclean.mjs    cleans public/data/cbd/landcover.webp in place, then run phonemaps.mjs (landcover.mjs calls it itself).
// Where a park's paving and the paths through it are mapped over each other, their codes came out of the rasteriser in alternating
// texels: some 17,000 islands of 1 or 2 m², each drawn as a scrap of its own bricks lying across the slabs. An island of a place's
// code under MIN m² (4-connected, one code) takes the code most common round it. R and B, and G on and near lawns, are not touched.
import sharp from "sharp";
import { fileURLToPath } from "node:url";
export const MIN = 60;
export function cleanPlaces(out, W, H, min = MIN) {
  const N = W * H, code = new Int16Array(N).fill(-1);             // -1: lawn or near it
  for (let p = 0; p < N; p++) if (out[p * 3] >= 230) code[p] = out[p * 3 + 1];
  let changed = 0;
  for (let pass = 0; pass < 6; pass++) {
    const seen = new Uint8Array(N), islands = [];
    for (let p = 0; p < N; p++) {
      if (seen[p] || code[p] < 64) continue;
      const px = [p], round = new Map(); seen[p] = 1;
      for (let k = 0; k < px.length; k++) {
        const q = px[k], x = q % W;
        for (const b of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) {
          if (b < 0 || b >= N) continue;
          if (code[b] === code[p]) { if (!seen[b]) { seen[b] = 1; px.push(b); } }
          else if (code[b] >= 0) round.set(code[b], (round.get(code[b]) || 0) + 1);
        }
      }
      if (px.length < min && round.size) islands.push([px, [...round].sort((a, b) => b[1] - a[1])[0][0]]);
    }
    if (!islands.length) break;
    islands.sort((a, b) => a[0].length - b[0].length);            // the smallest first; bigger ones look again next pass
    const most = Math.max(4, islands[Math.floor(islands.length * 0.9)][0].length);
    for (const [px, to] of islands) if (px.length <= most) for (const q of px) { code[q] = to; changed++; }
  }
  for (let p = 0; p < N; p++) if (code[p] >= 0) out[p * 3 + 1] = code[p];
  return changed;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  sharp.cache(false);
  const f = fileURLToPath(new URL("../../public/data/cbd/landcover.webp", import.meta.url));
  const { data, info } = await sharp(f).raw().toBuffer({ resolveWithObject: true });
  const before = Buffer.from(data), n = cleanPlaces(data, info.width, info.height); let other = 0, lawn = 0;
  for (let p = 0; p < info.width * info.height; p++) { if (before[p * 3] !== data[p * 3] || before[p * 3 + 2] !== data[p * 3 + 2]) other++; if (before[p * 3] < 230 && before[p * 3 + 1] !== data[p * 3 + 1]) lawn++; }
  const r = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).webp({ lossless: true, effort: 6, exact: true }).toBuffer();
  if (other || lawn) throw new Error("touched more than the paving");
  await sharp(r).toBuffer(); (await import("node:fs")).writeFileSync(f, r);
  console.log(n, "m² recoded;", r.length, "bytes");
}
