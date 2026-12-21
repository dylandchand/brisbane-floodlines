// npm run cbd:roofphoto (after cbd:roofs, cbd:roofshapes and cbd:roofplant; under a minute): the 2022 aerial photo on the CBD's roofs.
//
// The page draws every roof from its outline, and the photo (0.25 m, photo-025.raw) shows what is really on each one:
// plant, cooling towers, solar panels, membranes, skylights, terraces and pools. Here each drawn roof's pixels are cut
// from the photo into a tile-wide image, so the facade shader samples it at a roof fragment's own position (city.js;
// the city mesh has no room for a per-building attribute):
//   1. where the roof lies in the photo: shifted by the building's relief displacement (photoshift.mjs), found per
//      building from the photo's edges; under 12 m none (under half a metre on the ground); where the edges don't
//      settle it (conf under 2.5), a tier takes its outline's shift scaled by height, else the median shift per metre
//      of height of trusted buildings within 250 m, if they agree; else the roof is left out (blank);
//   2. what is drawn over it in the photo: a taller building leaning across it (its walls and roof as the photo shows
//      them, swept from its footprint to its shifted roof) leaves those pixels blank;
//   3. shadows other buildings cast on it: the sun's bearing from where towers' shadows fall, its height fitted to the
//      shadows on open ground; each building's shadow swept away from the sun, falling as it goes, gives the height
//      under which a point is shaded. Shaded roof pixels darker than the roof's lit ones are lifted by the ratio of
//      the roof's lit to shaded colours, channel by channel, so the pattern under the shadow stays;
//   4. what each roof's own things shade (plant, lift overruns, parapets, masts): shadows cast from the LiDAR's surface
//      (roofs-1m.bin) at the same sun; dark pixels there are filled from the lit roof round them, keeping their texture;
//      on pale roofs, small dark patches the LiDAR can't explain (30 m² or less) too; a roof wholly in a neighbour's
//      shadow takes the photo's typical lit-to-shaded ratio;
//   5. plant doubled: a ring 1.2 m wide round each measured plant box (roofplant.json), which the page draws standing,
//      takes the roof's colour round it;
//   6. the photo's light softened a little: brightness at 1.5–10 m scales pulled 12% toward the roof's broad tone, so
//      the morning sun the photo was taken in doesn't fight the scene's own (the LiDAR relief, roofrelief.mjs, shades
//      what stands on the roof); the fine pattern stays;
//   7. tones lifted a little (c' = 1 − (1 − c)^1.1) with a little contrast (×1.12 round 0.45) and saturation ×1.1:
//      the scene lights it again. (Until 21 Dec 2026 the lift was the ground photo's, ^1.5, the softening 35% and
//      the quality 70: roofs read as pale sheets, snow at night.)
// Output (WebP quality 84, 78 at 1 m): public/data/cbd/roofphoto.webp (0.5 m, 4000 × 4200, RGBA: alpha 255 on roofs, 0 elsewhere; colours spread
// a few metres past each roof's edge so mipmaps don't fade roofs into black) and roofphoto-low.webp (1 m, phones);
// data-raw/cbd/roofphoto-preview.png (1 m, blanks dark red). Drawing only: the model never reads it.
// Photo: the State's 2022 Brisbane CBD capture, CC BY-NC 4.0, © State of Queensland.
// --dry writes nothing; --stats prints the per-building table; --peek=x,y,w,h[;…] (local m) writes crops to PNGs (PEEK_OUT
// prefix) instead of the images.
import fs from "fs";
import sharp from "sharp";
import { AREA } from "./area.mjs";
import { fillRings } from "./raster.mjs";
import { RAW, OUT, W1, H1, dem } from "./lidar.mjs";
import { PX, WP, photoRGB, photoTools } from "./photoshift.mjs";

const PEEK = process.argv.find(a => a.startsWith("--peek="))?.slice(7).split(";").map(q => q.split(",").map(Number));   // x,y,w,h;… local m: crops to PNGs instead of writing
const DRY = process.argv.includes("--dry") || !!PEEK, STATS = process.argv.includes("--stats");
const t0 = performance.now(), log = s => console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${s}`);
const B = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
const rgb = await photoRGB(), T = photoTools(rgb);
log("photo read");

const W2 = AREA.W * 2, H2 = AREA.H * 2, N2 = W2 * H2;           // the output grid, 0.5 m
const shift = (rings, dx, dy) => rings.map(r => r.map((v, i) => v + (i & 1 ? dy : dx)));
const drawn = B.map(b => !b.hidden && !b.open);
const topOf = k => B[k].base + B[k].h;
const cen = b => { const r = b.rings[0]; let x = 0, y = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; } return [x / (r.length / 2), y / (r.length / 2)]; };

// ---- 1. Displacements ----
const D = B.map(() => null);                                   // { dx, dy, how }
B.forEach((b, k) => {
  if (!drawn[k]) return;
  if (b.h < 12) { D[k] = { dx: 0, dy: 0, how: "low" }; return; }
  const d = T.displacement(b);
  // A shift longer than 0.4 of the height or much shorter than the height allows is an edge of something else.
  if (d.conf >= 2.5 && Math.hypot(d.dx, d.dy) <= 0.4 * b.h) D[k] = { dx: d.dx, dy: d.dy, how: "edges", conf: d.conf };
});
log(`displacements: ${D.filter(d => d?.how === "edges").length} from the photo's edges`);
const trusted = [];
B.forEach((b, k) => { if (D[k]?.how === "edges" && b.h >= 20) trusted.push([...cen(b), D[k].dx / b.h, D[k].dy / b.h]); });
// The others: a tier takes its outline's shift; else the shift the neighbours suggest (median per metre of height
// within 250 m, 400 m if fewer than three), searched again close round it, where a weaker edge match will do (1.5 times
// the median); else the suggestion itself where the neighbours mostly agree; else, under 25 m, none.
function nearBest(b, px, py) {
  const S = T.samples(b), R = Math.min(90, 0.45 * b.h), all = [];
  for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) if (Math.hypot(dx, dy) <= R && Math.hypot(dx, dy) >= 2) all.push(T.edgeScore(S, dx, dy));
  all.sort((a, c) => a - c);
  const r = 0.1 * b.h + 1; let best = [px, py, 0];
  for (const step of [0.5, 0.25]) {
    const [cx, cy] = step === 0.5 ? [px, py] : [best[0], best[1]], span = step === 0.5 ? r : 1.5;
    for (let dy = cy - span; dy <= cy + span; dy += step) for (let dx = cx - span; dx <= cx + span; dx += step) {
      if (Math.hypot(dx - px, dy - py) > r) continue;
      const s = T.edgeScore(S, dx, dy); if (s > best[2]) best = [dx, dy, s];
    }
  }
  return { dx: best[0], dy: best[1], conf: best[2] / (all[all.length >> 1] || 1) };
}
B.forEach((b, k) => {
  if (!drawn[k] || D[k]) return;
  const o = b.of != null ? D[b.of] : null;
  if (o && o.how === "edges") { const s = b.h / B[b.of].h; D[k] = { dx: o.dx * s, dy: o.dy * s, how: "outline" }; return; }
  const [cx, cy] = cen(b);
  let near = trusted.filter(t => Math.hypot(t[0] - cx, t[1] - cy) < 250);
  if (near.length < 3) near = trusted.filter(t => Math.hypot(t[0] - cx, t[1] - cy) < 400);
  if (near.length >= 2) {
    const med = i => near.map(t => t[i]).sort((a, c) => a - c)[near.length >> 1], mx = med(2), my = med(3);
    const d = nearBest(b, mx * b.h, my * b.h);
    if (d.conf >= 1.5) { D[k] = { dx: d.dx, dy: d.dy, how: "near the neighbours'", conf: d.conf }; return; }
    const spread = near.filter(t => Math.hypot(t[2] - mx, t[3] - my) < 0.06).length / near.length;
    if (spread >= 0.5) { D[k] = { dx: mx * b.h, dy: my * b.h, how: "neighbours" }; return; }
  }
  if (b.h < 25) D[k] = { dx: 0, dy: 0, how: "none (low)" };
});
const how = {}; D.forEach(d => d && (how[d.how] = (how[d.how] || 0) + 1));
log(`displacements by source: ${JSON.stringify(how)}; ${B.filter((b, k) => drawn[k] && !D[k]).length} roofs left blank`);

// ---- Which roof shows where (0.5 m): the highest drawn piece over each point ----
const own = new Int32Array(N2).fill(-1), ownTop = new Float32Array(N2).fill(-Infinity);
B.forEach((b, k) => {
  if (!drawn[k]) return;
  const t = topOf(k);
  fillRings(b.rings, W2, H2, 0.5, (i, j) => { const c = j * W2 + i; if (t > ownTop[c]) { ownTop[c] = t; own[c] = k; } });
});

// ---- 2. What the photo shows over each point (0.5 m): every building swept from its footprint to its shifted roof ----
const seen = new Float32Array(N2).fill(-Infinity);
B.forEach((b, k) => {
  if (!drawn[k]) return;
  const d = D[k] || { dx: 0, dy: 0 }, L = Math.hypot(d.dx, d.dy), n = Math.max(1, Math.ceil(L / 0.5));
  for (let s = 0; s <= n; s++) {
    const t = s / n, z = b.base + (b.mh || 0) + (b.h - (b.mh || 0)) * t;
    fillRings(shift(b.rings, d.dx * t, d.dy * t), W2, H2, 0.5, (i, j) => { const c = j * W2 + i; if (z > seen[c]) seen[c] = z; });
  }
});
log("what the photo shows over each point");

// ---- 3. The sun, and the shadows buildings cast (1 m) ----
// Bearing: where tall buildings' shadows fall (dark pixels 0.5–0.9 of their height away), as walls.mjs finds it.
const bearing = (() => {
  const acc = new Float64Array(72);
  B.forEach(b => {
    if (b.hidden || b.open || b.part || b.h < 60) return;
    const [cx, cy] = cen(b), row = [];
    for (let a = 0; a < 72; a++) { const th = a * 5 * Math.PI / 180; let s = 0, n = 0; for (let d = b.h * 0.5; d < b.h * 0.9; d += 2) { const v = T.lum(cx + Math.sin(th) * d, cy - Math.cos(th) * d); if (v === v) { s += v < 50; n++; } } row.push(n ? s / n : 0); }
    const m = row.reduce((a, c) => a + c, 0) / 72; row.forEach((v, a) => acc[a] += v - m);
  });
  return acc.indexOf(Math.max(...acc)) * 5;                      // where shadows fall, degrees from north
})();
const sx = Math.sin(bearing * Math.PI / 180), sy = -Math.cos(bearing * Math.PI / 180);   // away from the sun, local axes
const ground = dem(2019);
const groundAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? NaN : ground[j * W1 + i]; };
// Height of the shadow over each 1 m square: the highest line from a building's top falling at tan(elevation) a metre.
function shadowField(tanE, only = null) {
  const f = new Float32Array(W1 * H1).fill(-Infinity);
  B.forEach((b, k) => {
    if (!drawn[k] || (only && !only(b))) return;
    const top = topOf(k), len = Math.min(400, (b.h + 5) / tanE);
    for (let t = 0; t <= len; t += 1) {
      const z = top - t * tanE;
      fillRings(shift(b.rings, sx * t, sy * t), W1, H1, 1, (i, j) => { const c = j * W1 + i; if (z > f[c]) f[c] = z; });
    }
  });
  return f;
}
// Elevation: the one whose shadows from buildings 40 m and taller, on open ground, best match the dark pixels there.
const openGround = new Uint8Array(W1 * H1);
for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) {
  const c2 = (2 * j) * W2 + 2 * i;
  if (own[c2] < 0 && seen[c2] === -Infinity && groundAt(i + 0.5, j + 0.5) === groundAt(i + 0.5, j + 0.5)) openGround[j * W1 + i] = 1;
}
let best = { f1: -1 };
for (let e = 25; e <= 75; e += 2.5) {
  const tanE = Math.tan(e * Math.PI / 180), f = shadowField(tanE, b => b.h >= 40);
  let tp = 0, fp = 0, fn = 0;
  for (let j = 0; j < H1; j += 2) for (let i = 0; i < W1; i += 2) {
    const c = j * W1 + i; if (!openGround[c]) continue;
    const near = f[c] > -Infinity || (i + 20 < W1 && f[c + 20] > -Infinity) || (i >= 20 && f[c - 20] > -Infinity) || (j >= 20 && f[c - 20 * W1] > -Infinity) || (j + 20 < H1 && f[c + 20 * W1] > -Infinity);
    if (!near) continue;                                     // only round the shadows' ends
    const shaded = f[c] > groundAt(i + 0.5, j + 0.5) + 0.5, dark = T.lum(i + 0.5, j + 0.5) < 50;
    if (shaded && dark) tp++; else if (shaded) fp++; else if (dark) fn++;
  }
  const f1 = 2 * tp / (2 * tp + fp + fn);
  if (f1 > best.f1) best = { e, f1, tanE };
}
log(`sun: shadows fall toward ${bearing}°, sun ${best.e}° up (shadow match on open ground F1 ${best.f1.toFixed(2)})`);
const shade = shadowField(best.tanE);
log("shadows on the roofs");

// ---- 4. Cut the roofs ----
const LUT = new Uint8Array(256);
for (let v = 0; v < 256; v++) LUT[v] = Math.round(255 * Math.min(1, Math.max(0, ((1 - (1 - v / 255) ** 1.1) - 0.45) * 1.12 + 0.45)));
const out = new Uint8Array(N2 * 4), shaded = new Uint8Array(N2), valid = new Uint8Array(N2);
const col = new Float32Array(N2 * 3);
const sample = (x, y, o) => {                                    // 0.5 m square at (x, y) from the 0.25 m photo: 2 × 2 mean
  const i = Math.round(x * PX) - 1, j = Math.round(y * PX) - 1;
  if (i < 0 || j < 0 || i + 1 >= WP || j + 1 >= AREA.H * PX) return false;
  for (let ch = 0; ch < 3; ch++) { let s = 0; for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) s += rgb[((j + b) * WP + i + a) * 3 + ch]; o[ch] = s / 4; }
  return true;
};
const px = [0, 0, 0], perRoof = new Map();                     // k → { lit: [], dark: [] } of pixel indices
for (let c = 0; c < N2; c++) {
  const k = own[c]; if (k < 0 || !D[k]) continue;
  const i = c % W2, j = (c - i) / W2, x = (i + 0.5) / 2, y = (j + 0.5) / 2, d = D[k];
  const s = (Math.floor(y + d.dy) * 2) * W2 + Math.floor((x + d.dx) * 2);   // the photo pixel, at 0.5 m
  if (s < 0 || s >= N2 || seen[Math.floor((y + d.dy) * 2) * W2 + Math.floor((x + d.dx) * 2)] > ownTop[c] + 0.6) continue;   // something taller in front
  if (!sample(x + d.dx, y + d.dy, px)) continue;
  valid[c] = 1;
  col[c * 3] = px[0]; col[c * 3 + 1] = px[1]; col[c * 3 + 2] = px[2];
  const sh = shade[Math.floor(y) * W1 + Math.floor(x)] > ownTop[c] + 0.4;
  if (!perRoof.has(k)) perRoof.set(k, { lit: [], dark: [] });
  (sh ? perRoof.get(k).dark : perRoof.get(k).lit).push(c);
  if (sh) shaded[c] = 1;
}
log(`roof pixels cut: ${valid.reduce((a, v) => a + v, 0)} (${(valid.reduce((a, v) => a + v, 0) / 4e4).toFixed(1)} ha)`);
// Shadows lifted: per roof, the ratio of its lit pixels' median colour to its shaded ones', applied where a shaded
// pixel is darker than the geometric mean of the two (so dark things in the sun, and lit patches the sweep got wrong,
// stay as they are), easing in over the darkest part. A roof wholly in shadow takes the median ratio of the others.
const lumOf = c => 0.3 * col[c * 3] + 0.59 * col[c * 3 + 1] + 0.11 * col[c * 3 + 2];
const medCh = (list, ch) => { const v = list.map(c => col[c * 3 + ch]).sort((a, b) => a - b); return v[v.length >> 1]; };
const ratios = [];
for (const [, r] of perRoof) if (r.lit.length >= 40 && r.dark.length >= 40) ratios.push([0, 1, 2].map(ch => medCh(r.lit, ch) / Math.max(4, medCh(r.dark, ch))));
const typical = [0, 1, 2].map(ch => ratios.map(r => r[ch]).sort((a, b) => a - b)[ratios.length >> 1] || 2.5);
let lifted = 0;
for (const [, r] of perRoof) {
  if (r.dark.length < 12) continue;
  const own = r.lit.length >= 40 && r.dark.length >= 40;
  const gain = own ? [0, 1, 2].map(ch => Math.min(5, Math.max(1, medCh(r.lit, ch) / Math.max(4, medCh(r.dark, ch))))) : typical;
  const litL = own ? r.lit.map(lumOf).sort((a, b) => a - b)[r.lit.length >> 1] : 150, darkL = r.dark.map(lumOf).sort((a, b) => a - b)[r.dark.length >> 1];
  // Shade in this photo is dark (under about 60 of 255): where the sweep's "shaded" pixels aren't much darker than the
  // lit ones, the sweep is wrong there (a roof's own tiles, a misjudged height), and nothing is lifted.
  if (own && darkL > 0.6 * litL) continue;
  const hi = Math.min(80, Math.sqrt(Math.max(1, litL * darkL))), lo = Math.min(hi * 0.8, darkL * 1.15);
  for (const c of r.dark) {
    const l = lumOf(c), w = l >= hi ? 0 : l <= lo ? 1 : (hi - l) / (hi - lo);
    if (w <= 0) continue;
    for (let ch = 0; ch < 3; ch++) col[c * 3 + ch] = Math.min(255, col[c * 3 + ch] * (1 + (gain[ch] - 1) * w));
    lifted++;
  }
}
log(`shadows lifted on ${lifted} pixels (typical gain ${typical.map(v => v.toFixed(2)).join(", ")})`);

// ---- 5. What each roof's own things shade, plant doubled, and the photo's light softened ----
// Per roof: its pixels and their bounding box, for local means over the roof alone (integral images).
const roofs = [];
for (const [k, r] of perRoof) {
  const pix = Int32Array.from([...r.lit, ...r.dark]);
  let i0 = W2, j0 = H2, i1 = 0, j1 = 0;
  for (const c of pix) { const i = c % W2, j = (c - i) / W2; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
  roofs.push({ k, pix, i0, j0, i1, j1 });
}
// The mean colour (and the weight) of a roof's pixels within rpx pixels of each of its pixels, weighted by w(c).
function localMean(R, w, rpx) {
  const bw = R.i1 - R.i0 + 2, bh = R.j1 - R.j0 + 2, I = new Float64Array(bw * bh * 4), n = R.pix.length, out = new Float32Array(n * 4);
  for (const c of R.pix) {
    const v = w(c); if (!v) continue;
    const i = c % W2 - R.i0 + 1, j = (c - c % W2) / W2 - R.j0 + 1, o = (j * bw + i) * 4;
    I[o] += col[c * 3] * v; I[o + 1] += col[c * 3 + 1] * v; I[o + 2] += col[c * 3 + 2] * v; I[o + 3] += v;
  }
  for (let j = 1; j < bh; j++) for (let i = 1; i < bw; i++) for (let ch = 0; ch < 4; ch++) {
    const o = (j * bw + i) * 4 + ch; I[o] += I[o - 4] + I[o - bw * 4] - I[o - bw * 4 - 4];
  }
  for (let p = 0; p < n; p++) {
    const c = R.pix[p], i = c % W2 - R.i0 + 1, j = (c - c % W2) / W2 - R.j0 + 1;
    const a = Math.max(0, i - rpx - 1), b = Math.max(0, j - rpx - 1), e = Math.min(bw - 1, i + rpx), f = Math.min(bh - 1, j + rpx);
    for (let ch = 0; ch < 4; ch++) out[p * 4 + ch] = I[(f * bw + e) * 4 + ch] - I[(b * bw + e) * 4 + ch] - I[(f * bw + a) * 4 + ch] + I[(b * bw + a) * 4 + ch];
  }
  return out;
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// a. The roof's own shadows: plant, lift overruns, parapets, masts. The LiDAR's surface (the highest building point
// per metre, 2019) is the shadow casters' heights: a point is in shade where, looking toward the sun, something stands
// above the line rising at the sun's angle (taken 15% lower, since the photo is a mosaic of frames taken at different
// times), or within a metre the roof ends (a parapet). That is where a shadow may lie, widened a metre for the LiDAR's
// and the photo's placing; there, pixels much darker than the roof round them are shadow, filled with the mean colour
// of the lit roof within 4 m times their own brightness against the shadow's (so the texture under it stays), easing
// in from 0.92 to 0.65 of the roof's brightness.
const dsmBuf = fs.readFileSync(new URL("roofs-1m.bin", RAW)), dsm = new Float32Array(dsmBuf.buffer.slice(dsmBuf.byteOffset, dsmBuf.byteOffset + W1 * H1 * 4));
const tanS = best.tanE * 0.85, geo = new Uint8Array(N2);
for (const R of roofs) for (const c of R.pix) {
  const i = c % W2, j = (c - i) / W2, x = (i + 0.5) / 2, y = (j + 0.5) / 2;
  const z = dsm[Math.floor(y) * W1 + Math.floor(x)], z0 = z === z ? Math.min(z, ownTop[c]) : ownTop[c];
  for (let t = 0.5; t <= 100; t += t < 10 ? 0.5 : 1) {
    const qx = x - sx * t, qy = y - sy * t, qi = Math.floor(qx), qj = Math.floor(qy);
    if (qi < 0 || qj < 0 || qi >= W1 || qj >= H1) break;
    if (t <= 1 && own[Math.floor(qy * 2) * W2 + Math.floor(qx * 2)] !== R.k) { geo[c] = 1; break; }
    const h = dsm[qj * W1 + qi];
    if (h > z0 + 0.3 + t * tanS) { geo[c] = 1; break; }
  }
}
const maybe = new Uint8Array(N2);
for (let c = 0; c < N2; c++) if (geo[c]) {
  const i = c % W2, j = (c - i) / W2;
  for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < W2 && jj < H2) maybe[jj * W2 + ii] = 1; }
}
let selfLifted = 0, blobs = 0;
const Lof = c => 0.3 * col[c * 3] + 0.59 * col[c * 3 + 1] + 0.11 * col[c * 3 + 2];
// Fill a roof's pixels weighted w (0–1) with the lit roof's colour round them (within 4 m, else 12 m, else the roof's
// mean) times their brightness against the shadow's within 2 m, raised to 0.8; never darker than they were.
function fillShade(R, ws, ref) {
  const lit = localMean(R, c => (ws.get(c) ? 0 : 1), 8), litWide = localMean(R, c => (ws.get(c) ? 0 : 1), 24);
  const dark = localMean(R, c => ((ws.get(c) || 0) > 0.5 ? 1 : 0), 4);
  const roofMean = [0, 1, 2].map(ch => { let s = 0, n = 0; for (const c of R.pix) if (!ws.get(c)) { s += col[c * 3 + ch]; n++; } return n ? s / n : ref; });
  R.pix.forEach((c, p) => {
    const w = ws.get(c); if (!w) return;
    const m = lit[p * 4 + 3] >= 12 ? lit.subarray(p * 4, p * 4 + 4) : litWide[p * 4 + 3] >= 12 ? litWide.subarray(p * 4, p * 4 + 4) : null;
    const fill = m ? [m[0] / m[3], m[1] / m[3], m[2] / m[3]] : roofMean;
    const dL = dark[p * 4 + 3] > 0 ? (0.3 * dark[p * 4] + 0.59 * dark[p * 4 + 1] + 0.11 * dark[p * 4 + 2]) / dark[p * 4 + 3] : Lof(c);
    const tex = Math.max(0.7, Math.min(1.4, Lof(c) / Math.max(4, dL))) ** 0.8;
    for (let ch = 0; ch < 3; ch++) { const v = col[c * 3 + ch], f = Math.min(255, fill[ch] * tex); if (f > v) col[c * 3 + ch] = v + (f - v) * w; }
  });
}
const pct = (list, q) => list[Math.floor(q * (list.length - 1))];
for (const R of roofs) {
  if (R.pix.length < 16) continue;
  const free = Array.from(R.pix).filter(c => !maybe[c]).map(Lof).sort((a, b) => a - b);
  // A roof lying wholly in a taller neighbour's shadow has no lit part to borrow from: its shaded pixels take the
  // photo's typical lit-to-shaded ratio, easing out from 50 to 100 of 255.
  if (free.length < 0.15 * R.pix.length && free.length < 200) {
    for (const c of R.pix) if (maybe[c]) {
      const w = 1 - smooth(50, 100, Lof(c));
      for (let ch = 0; ch < 3; ch++) col[c * 3 + ch] = Math.min(255, col[c * 3 + ch] * (1 + (typical[ch] - 1) * w));
    }
    continue;
  }
  const ref = pct(free.length >= 40 ? free : Array.from(R.pix).map(Lof).sort((a, b) => a - b), 0.65);
  const ws = new Map();
  for (const c of R.pix) if (maybe[c]) { const w = 1 - smooth(0.65 * ref, 0.92 * ref, Lof(c)); if (w > 0) ws.set(c, w); }
  if (ws.size) { fillShade(R, ws, ref); selfLifted += ws.size; }
  // What the LiDAR can't explain (plant put up since 2019, a shadow cast across from a roof the LiDAR saw lower): on a
  // pale roof, small patches much darker than it (under 0.45 of its brightness, 30 m² or less, joined 4-way) with a
  // half-metre rim, filled the same way. Larger dark areas are left: dark membranes, solar arrays, glass.
  if (ref < 120) continue;
  const darkSet = new Set(Array.from(R.pix).filter(c => Lof(c) < 0.45 * ref)), seenB = new Set(), ws2 = new Map();
  for (const c0 of darkSet) {
    if (seenB.has(c0)) continue;
    const comp = [c0]; seenB.add(c0);
    for (let q = 0; q < comp.length && comp.length <= 121; q++) for (const o of [-1, 1, -W2, W2]) { const d = comp[q] + o; if (darkSet.has(d) && !seenB.has(d)) { seenB.add(d); comp.push(d); } }
    if (comp.length > 120) continue;
    blobs++;
    for (const c of comp) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const d = c + b * W2 + a; if (own[d] !== R.k || !valid[d]) continue;
      const w = 1 - smooth(0.5 * ref, 0.8 * ref, Lof(d)); if (w > (ws2.get(d) || 0)) ws2.set(d, w);
    }
  }
  if (ws2.size) { fillShade(R, ws2, ref); selfLifted += ws2.size; }
}
log(`roofs' own shadows: ${(geo.reduce((a, v) => a + v, 0) / 4e4).toFixed(1)} ha could be shaded, ${selfLifted} pixels filled, ${blobs} small dark patches`);

// b. Plant doubled: where the page stands a measured plant box (roofplant.json), the photo's own picture of that plant
// reaches past the box's sides (the LiDAR's box is squared off, and the plant leans in the photo). A ring 1.2 m wide
// round each box takes the roof's colour round it, keeping a little of the texture.
const plantRoofs = JSON.parse(fs.readFileSync(new URL("roofplant.json", OUT))).roofs;
const ring = new Uint8Array(N2), boxIn = new Uint8Array(N2);
let boxes = 0;
for (const R of roofs) {
  const lp = plantRoofs[R.k]; if (!lp) continue;
  for (const [bx, by, hu, hv, ang, h] of lp[1]) {
    if (h < 1) continue;
    boxes++;
    const ca = Math.cos(ang), sa = Math.sin(ang), E = Math.hypot(hu, hv) + 1.5;
    for (let j = Math.max(0, Math.floor((by - E) * 2)); j <= Math.min(H2 - 1, Math.ceil((by + E) * 2)); j++)
      for (let i = Math.max(0, Math.floor((bx - E) * 2)); i <= Math.min(W2 - 1, Math.ceil((bx + E) * 2)); i++) {
        const c = j * W2 + i; if (own[c] !== R.k) continue;
        const dx = (i + 0.5) / 2 - bx, dy = (j + 0.5) / 2 - by, u = Math.abs(dx * ca + dy * sa), v = Math.abs(-dx * sa + dy * ca);
        if (u <= hu - 0.2 && v <= hv - 0.2) boxIn[c] = 1;
        else if (u <= hu + 1.2 && v <= hv + 1.2) ring[c] = 1;
      }
  }
}
let ringFilled = 0;
for (const R of roofs) {
  if (!R.pix.some(c => ring[c] && !boxIn[c])) continue;
  const bg = localMean(R, c => (ring[c] || boxIn[c] || maybe[c] ? 0 : 1), 10), bgWide = localMean(R, c => (ring[c] || boxIn[c] ? 0 : 1), 30);
  const near = localMean(R, () => 1, 4);
  R.pix.forEach((c, p) => {
    if (!ring[c] || boxIn[c]) return;
    const m = bg[p * 4 + 3] >= 12 ? bg.subarray(p * 4, p * 4 + 4) : bgWide[p * 4 + 3] >= 12 ? bgWide.subarray(p * 4, p * 4 + 4) : null;
    if (!m) return;
    const nL = (0.3 * near[p * 4] + 0.59 * near[p * 4 + 1] + 0.11 * near[p * 4 + 2]) / near[p * 4 + 3];
    const tex = Math.max(0.8, Math.min(1.25, Lof(c) / Math.max(4, nL))) ** 0.35;
    for (let ch = 0; ch < 3; ch++) col[c * 3 + ch] = Math.min(255, m[ch] / m[3] * tex);
    ringFilled++;
  });
}
log(`plant: ${boxes} measured boxes, ${ringFilled} pixels round them take the roof's colour`);

// c. The photo's light, softened: it was taken in the morning sun, and what stands on a roof shows a lit and a shaded
// side and soft shading a few metres across. The brightness at 1.5–10 m scales is pulled 12% toward the roof's broad
// tone (the ratio of a 10 m mean to a 1.5 m mean, to the power 0.12), so the scene's own light carries the roof; the
// fine pattern (seams, panels, gravel) stays.
for (const R of roofs) {
  if (R.pix.length < 16) continue;
  const fine = localMean(R, () => 1, 3), broad = localMean(R, () => 1, 20);
  const f = Float32Array.from(R.pix, (c, p) => {
    const a = (0.3 * fine[p * 4] + 0.59 * fine[p * 4 + 1] + 0.11 * fine[p * 4 + 2]) / fine[p * 4 + 3];
    const b = (0.3 * broad[p * 4] + 0.59 * broad[p * 4 + 1] + 0.11 * broad[p * 4 + 2]) / broad[p * 4 + 3];
    return Math.max(0.85, Math.min(1.25, (Math.max(4, b) / Math.max(4, a)) ** 0.12));
  });
  R.pix.forEach((c, p) => { for (let ch = 0; ch < 3; ch++) col[c * 3 + ch] = Math.min(255, col[c * 3 + ch] * f[p]); });
}
log("the photo's light softened");

// Edges: the outermost half metre of each roof (gutter, wall top, the ground beside where the outline and the photo
// differ) takes the colour of the roof just inside it, as do gaps where something leans over a roof in the photo, up to
// 4 m across; colours spread 4 m past every roof too (for the mipmaps), and alpha marks roofs.
const edge = new Uint8Array(N2);
for (let c = 0; c < N2; c++) {
  if (!valid[c]) continue;
  const i = c % W2, k = own[c];
  if (i < 1 || i >= W2 - 1 || c < W2 || c >= N2 - W2 || own[c - 1] !== k || own[c + 1] !== k || own[c - W2] !== k || own[c + W2] !== k) edge[c] = 1;
}
let filled = new Uint8Array(N2);
for (let c = 0; c < N2; c++) filled[c] = valid[c] && !edge[c] ? 1 : 0;
for (let pass = 0; pass < 8; pass++) {
  const next = filled.slice();
  for (let c = W2; c < N2 - W2; c++) {
    if (filled[c]) continue;
    let s0 = 0, s1 = 0, s2 = 0, m = 0;
    for (const o of [-1, 1, -W2, W2]) if (filled[c + o]) { s0 += col[(c + o) * 3]; s1 += col[(c + o) * 3 + 1]; s2 += col[(c + o) * 3 + 2]; m++; }
    if (m) { col[c * 3] = s0 / m; col[c * 3 + 1] = s1 / m; col[c * 3 + 2] = s2 / m; next[c] = 1; }
  }
  filled = next;
}
const sat = 1.1;
let onRoofs = 0;
for (let c = 0; c < N2; c++) {
  let r = 128, g = 128, b = 124;
  if (filled[c]) { r = LUT[Math.round(col[c * 3])]; g = LUT[Math.round(col[c * 3 + 1])]; b = LUT[Math.round(col[c * 3 + 2])]; }
  const l = 0.3 * r + 0.59 * g + 0.11 * b, cl = v => Math.max(0, Math.min(255, Math.round(l + (v - l) * sat)));
  out[c * 4] = cl(r); out[c * 4 + 1] = cl(g); out[c * 4 + 2] = cl(b);
  const a = own[c] >= 0 && D[own[c]] && filled[c] ? 255 : 0;     // small gaps (what leans over a roof's edge) filled in
  out[c * 4 + 3] = a; if (a) onRoofs++;
}
log(`${(onRoofs / 4e4).toFixed(1)} ha of roof in the image`);

if (PEEK) for (const [n, [x0, y0, w, h]] of PEEK.entries()) {
  const pw = w * 2, ph = h * 2, buf = Buffer.alloc(pw * ph * 3);
  for (let j = 0; j < ph; j++) for (let i = 0; i < pw; i++) {
    const c = (y0 * 2 + j) * W2 + x0 * 2 + i, o = (j * pw + i) * 3;
    if (out[c * 4 + 3]) { buf[o] = out[c * 4]; buf[o + 1] = out[c * 4 + 1]; buf[o + 2] = out[c * 4 + 2]; } else { buf[o] = 32; buf[o + 1] = 48; buf[o + 2] = 64; }
  }
  await sharp(buf, { raw: { width: pw, height: ph, channels: 3 } }).resize(w > 150 ? pw : pw * 2, w > 150 ? ph : ph * 2, { kernel: "nearest" }).png().toFile((process.env.PEEK_OUT || "peek") + n + ".png");
  log("peek written");
}
if (STATS) B.forEach((b, k) => drawn[k] && console.log(k, (b.name || "").slice(0, 28).padEnd(28), b.h.toFixed(1).padStart(6), D[k] ? `${D[k].how} ${D[k].dx.toFixed(1)} ${D[k].dy.toFixed(1)}` : "blank"));
if (!DRY) {
  const raw = { raw: { width: W2, height: H2, channels: 4 }, limitInputPixels: false };
  for (const [name, w, q] of [["roofphoto.webp", W2, 84], ["roofphoto-low.webp", AREA.W, 78]]) {
    let img = sharp(Buffer.from(out.buffer), raw);
    if (w !== W2) img = sharp(await img.resize(w, Math.round(w * H2 / W2), { kernel: "linear" }).raw().toBuffer(), { raw: { width: w, height: Math.round(w * H2 / W2), channels: 4 }, limitInputPixels: false });
    const buf = await img.webp({ quality: q, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer();
    fs.writeFileSync(new URL(name, OUT), buf);
    log(`${name}: ${(buf.length / 1e6).toFixed(2)} MB`);
  }
  const prev = Buffer.alloc(W1 * H1 * 3);
  for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) {
    const c = (2 * j) * W2 + 2 * i, o = (j * W1 + i) * 3;
    if (out[c * 4 + 3]) { prev[o] = out[c * 4]; prev[o + 1] = out[c * 4 + 1]; prev[o + 2] = out[c * 4 + 2]; }
    else if (own[c] >= 0) { prev[o] = 120; prev[o + 1] = 20; prev[o + 2] = 30; }
    else { prev[o] = prev[o + 1] = prev[o + 2] = 30; }
  }
  await sharp(prev, { raw: { width: W1, height: H1, channels: 3 } }).png().toFile(new URL("roofphoto-preview.png", RAW).pathname.replace(/^\/([A-Z]:)/, "$1"));
  log("data-raw/cbd/roofphoto-preview.png");
}
