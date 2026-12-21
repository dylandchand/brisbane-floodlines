// npm run cbd:roofrelief (after cbd:roofs, cbd:roofshapes and cbd:roofplant; the first run reads the point cloud,
// about 3 minutes, then seconds): what stands on the CBD's roofs as a relief texture, from the 2019 LiDAR.
//
// The page draws most roofs as flat caps with the 2022 photo on them (roofphoto.mjs), so air-conditioning units,
// skylights, ducts, walkways, upstands and plant were painted flat, lit as flat and cast nothing. The point cloud
// carries about 25 building points per m² on roofs (several swaths overlap): 5–6 in a 0.5 m square. Here:
//   1. the highest building-class point per 0.5 m square over the tile (lidar.mjs surface(), cached as
//      data-raw/cbd/roofs-05.bin), moved to GDA2020 like the 1 m surfaces;
//   2. which drawn roof each square belongs to (the highest drawn cap over it: buildings.json outlines, tiers and parts
//      not hidden or open; shaped roofs, which are geometry already, left out) and that cap's height (the building's
//      base plus its measured roof level from roofplant.json, else its height);
//   3. the surface on each roof: a 3 × 3 median of the squares on the same roof (stray points, the wall's edge),
//      squares with no point taking the cap; never under the cap less 2 m (gutters, returns from the ground beside);
//   4. ambient occlusion over that surface (and every roof round it): 12 directions, out to 12 m, the horizon's angle;
//   5. what the page stands as geometry (measured plant boxes 2.5 m or more tall: city.js measuredPlant, GEO_MIN) is
//      flattened to the cap for the normals and the height, so the relief doesn't stand a second copy beside it; the
//      occlusion keeps it (a box darkens the roof at its foot);
//   6. normals from the flattened surface (central differences over 1 m), with a dead zone of 0.05 (a slope of 1 in 20)
//      for the points' noise: flat membrane stays flat.
// Output: public/data/cbd/roofrelief.webp (0.5 m, 4000 × 4200, RGBA, lossless; the normal in steps of 6 and the occlusion of 12):
//   R, G the normal's x and z (east, south) as 0.5 + n / 2; B the occlusion (255 open); A the height above the cap in
//   5 cm steps from −0.45 m to 5.9 m as 128 … 255, 0 off the roofs it serves. Off them RGB is a flat normal, open (128, 128, 255),
//   so mipmaps fade to flat at a roof's edge.
// And roofrelief-2m.webp (2 m, 1000 × 1050, phones; RGB lossy): the same averaged over 4 × 4 squares (alpha: the most of them).
// data-raw/cbd/roofrelief-preview.png: the occlusion and lit normals at 1 m, to check by eye.
// city.js samples it in roofLook (lighting normals, occlusion, small shadows toward the sun, parallax near). Drawing
// only: the model never sees it. LiDAR CC BY 4.0, © State of Queensland.
// --dry writes nothing.
import fs from "fs";
import zlib from "zlib";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { surface, CLASS, RAW, OUT, W1, H1 } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";

export const GEO_MIN = 2.5;                    // measured plant this tall (m above the roof level) stays geometry in city.js
const DRY = process.argv.includes("--dry");
const t0 = performance.now(), log = s => console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${s}`);
const GW = W1 * 2, GH = H1 * 2, N = GW * GH;
const Z = await surface([CLASS.BUILDING], "roofs-05.bin", "building", false, 2);
log("0.5 m surface");
const B = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
const P = JSON.parse(fs.readFileSync(new URL("roofplant.json", OUT))).roofs;

// Shaped roofs (roofshapes.bin, kind 1) are drawn as geometry: no relief on them.
const shaped = new Set();
{
  const sh = zlib.gunzipSync(fs.readFileSync(new URL("roofshapes.bin", OUT))), dv = new DataView(sh.buffer, sh.byteOffset);
  let o = 12;
  for (let n = dv.getUint32(8, true); n > 0; n--) {
    const k = dv.getUint16(o, true), kind = dv.getUint8(o + 2); o += 3;
    if (kind === 2) { o += 4; continue; }
    const nv = dv.getUint32(o + 12, true), nt = dv.getUint32(o + 16, true);
    o += 28 + nv * 6 + nt * 3 * (nv > 65535 ? 4 : 2);
    shaped.add(k);
  }
}

// ---- 2. Whose roof, and its cap ----
const capOf = k => B[k].base + (P[k] ? P[k][0] : B[k].h);
const owner = new Int32Array(N).fill(-1);
B.forEach((b, k) => {
  if (b.hidden || b.open || shaped.has(k)) return;
  const c = capOf(k);
  fillRings(b.rings, GW, GH, 0.5, (i, j) => { const o = j * GW + i; if (owner[o] < 0 || capOf(owner[o]) < c) owner[o] = k; });
});
// A shaped roof standing over a flat one (a tower's tier) takes its squares back: they are its own.
B.forEach((b, k) => {
  if (b.hidden || b.open || !shaped.has(k)) return;
  const top = b.base + b.h;
  fillRings(b.rings, GW, GH, 0.5, (i, j) => { const o = j * GW + i; if (owner[o] >= 0 && capOf(owner[o]) < top) owner[o] = -1; });
});
log("roofs placed");

// ---- 3. The surface on each roof ----
const H = new Float32Array(N).fill(NaN), w = [];
for (let j = 1; j < GH - 1; j++) for (let i = 1; i < GW - 1; i++) {
  const o = j * GW + i, k = owner[o]; if (k < 0) continue;
  w.length = 0;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const q = o + dj * GW + di, z = Z[q]; if (z === z && owner[q] === k) w.push(z); }
  const cap = capOf(k);
  if (!w.length) { H[o] = cap; continue; }
  w.sort((a, b) => a - b);
  H[o] = Math.max(w[w.length >> 1], cap - 2);
}
for (let o = 0; o < N; o++) if (owner[o] >= 0 && H[o] !== H[o]) H[o] = capOf(owner[o]);

// ---- 4. Occlusion (from the whole surface, geometry and all) ----
const AO = new Uint8Array(N).fill(255), dirs = [...Array(12)].map((_, a) => [Math.cos(a * Math.PI / 6), Math.sin(a * Math.PI / 6)]);
const steps = [1, 2, 3, 4, 6, 8, 11, 15, 20, 24];                 // in 0.5 m squares
for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
  const o = j * GW + i; if (owner[o] < 0) continue;
  const h0 = H[o]; let occ = 0;
  for (const [dx, dy] of dirs) {
    let m = 0;
    for (const s of steps) {
      const x = Math.round(i + dx * s), y = Math.round(j + dy * s);
      if (x < 0 || y < 0 || x >= GW || y >= GH) break;
      const h = H[y * GW + x]; if (h === h) m = Math.max(m, (h - h0) / (s * 0.5));
    }
    occ += m / Math.hypot(1, m);
  }
  AO[o] = Math.round(255 * Math.max(0, 1 - occ / dirs.length));
}
log("occlusion");

// ---- 5. What stands as geometry, flattened ----
const F = H.slice();
let flat = 0;
B.forEach((b, k) => {
  const lp = P[k]; if (!lp) return;
  for (const [bx, by, hu, hv, ang, h] of lp[1]) {
    if (h < GEO_MIN) continue;
    const ca = Math.cos(ang), sa = Math.sin(ang), E = Math.hypot(hu, hv) + 1.5;
    for (let j = Math.max(0, Math.floor((by - E) * 2)); j <= Math.min(GH - 1, Math.ceil((by + E) * 2)); j++)
      for (let i = Math.max(0, Math.floor((bx - E) * 2)); i <= Math.min(GW - 1, Math.ceil((bx + E) * 2)); i++) {
        const o = j * GW + i; if (owner[o] !== k) continue;
        const dx = (i + 0.5) / 2 - bx, dy = (j + 0.5) / 2 - by, u = Math.abs(dx * ca + dy * sa), v = Math.abs(-dx * sa + dy * ca);
        // the box and 0.9 m round it (its edge in the LiDAR is soft, and roofplant.mjs's traced outline of it can
        // reach 0.75 m past it; a ramp up to it would stand beside it)
        if (u <= hu + 0.9 && v <= hv + 0.9) { F[o] = Math.min(F[o], capOf(k) + 0.2); flat++; }
      }
  }
});
log(`geometry flattened: ${(flat / 4e4).toFixed(2)} ha`);

// ---- 6. Normals, height, pack ----
const out = Buffer.alloc(N * 4);
let served = 0;
for (let o = 0; o < N; o++) { out[o * 4] = 128; out[o * 4 + 1] = 128; out[o * 4 + 2] = 255; }
const dead = v => Math.sign(v) * Math.max(0, Math.abs(v) - 0.05);
for (let j = 1; j < GH - 1; j++) for (let i = 1; i < GW - 1; i++) {
  const o = j * GW + i, k = owner[o]; if (k < 0) continue;
  const g = q => (owner[q] === k ? F[q] : F[o]);
  const gx = dead(g(o + 1) - g(o - 1)), gz = dead(g(o + GW) - g(o - GW));   // over 1 m
  const L = Math.hypot(gx, 1, gz);
  // Quantised (normals in steps of 6, occlusion 12) so the lossless WebP stays near 3 MB: lossy WebP keeps R and G
  // (the normal) at half resolution, which blurred every edge and left rings round chimneys.
  const qn = v => Math.min(255, 128 + Math.round((v * 127.5) / 6) * 6);
  out[o * 4] = qn(-gx / L);
  out[o * 4 + 1] = qn(-gz / L);
  out[o * 4 + 2] = Math.min(255, Math.round(AO[o] / 12) * 12);
  // 128 + the code: browsers premultiply colour by alpha on the way to the GPU, and at alpha 10 (a roof at its cap)
  // that left the normal and occlusion a few levels each (blobby, with rings). At 128 and over it costs a step at most.
  out[o * 4 + 3] = 128 + Math.max(0, Math.min(127, Math.round((F[o] - capOf(k) + 0.45) / 0.05)));
  served++;
}
log(`${(served / 4e4).toFixed(1)} ha of roof served`);

// Phones: 2 m, averaged (alpha: the most of the 16 squares' codes, 0 if under half are roof).
const W4 = GW / 4, H4 = GH / 4, low = Buffer.alloc(W4 * H4 * 4);
for (let y = 0; y < H4; y++) for (let x = 0; x < W4; x++) {
  const s = [0, 0, 0], a = []; let n = 0;
  for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) {
    const o = ((y * 4 + b) * GW + x * 4 + c) * 4;
    for (let ch = 0; ch < 3; ch++) s[ch] += out[o + ch];
    if (out[o + 3]) { a.push(out[o + 3]); n++; }
  }
  const p = (y * W4 + x) * 4;
  for (let ch = 0; ch < 3; ch++) low[p + ch] = Math.round(s[ch] / 16);
  a.sort((u, v) => u - v);
  low[p + 3] = n >= 8 ? a[a.length - 1] : 0;
}

const RAWOUT = process.argv.find(a => a.startsWith("--raw="));
if (RAWOUT) fs.writeFileSync(RAWOUT.slice(6), out);
if (!DRY) {
  const write = async (name, buf, w, h, opt) => {
    const webp = await sharp(buf, { raw: { width: w, height: h, channels: 4 }, limitInputPixels: false })
      .webp(opt).toBuffer();
    fs.writeFileSync(new URL(name, OUT), webp);
    log(`${name}: ${(webp.length / 1e6).toFixed(2)} MB`);
  };
  await write("roofrelief.webp", out, GW, GH, { lossless: true, effort: 6, exact: true });
  // at 2 m the normals are smooth averages: lossy keeps them well (a third of the size)
  await write("roofrelief-2m.webp", low, W4, H4, { quality: 85, alphaQuality: 100, effort: 6, exact: true, smartSubsample: false });
  // preview at 1 m: the occlusion times the normal lit from the north-west
  const pv = Buffer.alloc(W1 * H1 * 3);
  for (let y = 0; y < H1; y++) for (let x = 0; x < W1; x++) {
    const o = ((2 * y) * GW + 2 * x) * 4, p = (y * W1 + x) * 3;
    if (!out[o + 3]) { pv[p] = pv[p + 1] = pv[p + 2] = 24; continue; }
    const nx = out[o] / 127.5 - 1, nz = out[o + 1] / 127.5 - 1, ny = Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz));
    const v = Math.max(0, -0.5 * nx - 0.5 * nz + 0.7 * ny) * out[o + 2] / 255 * 255;
    pv[p] = pv[p + 1] = pv[p + 2] = Math.min(255, v);
  }
  await sharp(pv, { raw: { width: W1, height: H1, channels: 3 } }).png().toFile(fileURLToPath(new URL("roofrelief-preview.png", RAW)));
  log("data-raw/cbd/roofrelief-preview.png");
}
