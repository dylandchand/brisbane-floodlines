// npm run cbd:roofphoto (after cbd:roofs; about a minute): the 2022 aerial photo on the CBD's roofs.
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
//   4. tones lifted as photo.mjs lifts the ground photo (c' = 1 − (1 − c)^1.5, saturation ×1.1): the scene lights it
//      again.
// Output: public/data/cbd/roofphoto.webp (0.5 m, 4000 × 4200, RGBA: alpha 255 on roofs, 0 elsewhere; colours spread
// a few metres past each roof's edge so mipmaps don't fade roofs into black) and roofphoto-low.webp (1 m, phones);
// data-raw/cbd/roofphoto-preview.png (1 m, blanks dark red). Drawing only: the model never reads it.
// Photo: the State's 2022 Brisbane CBD capture, CC BY-NC 4.0, © State of Queensland.
// --dry writes nothing; --stats prints the per-building table.
import fs from "fs";
import sharp from "sharp";
import { AREA } from "./area.mjs";
import { fillRings } from "./raster.mjs";
import { RAW, OUT, W1, H1, dem } from "./lidar.mjs";
import { PX, WP, photoRGB, photoTools } from "./photoshift.mjs";

const DRY = process.argv.includes("--dry"), STATS = process.argv.includes("--stats");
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
for (let v = 0; v < 256; v++) LUT[v] = Math.round(255 * (1 - (1 - v / 255) ** 1.5));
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

if (STATS) B.forEach((b, k) => drawn[k] && console.log(k, (b.name || "").slice(0, 28).padEnd(28), b.h.toFixed(1).padStart(6), D[k] ? `${D[k].how} ${D[k].dx.toFixed(1)} ${D[k].dy.toFixed(1)}` : "blank"));
if (!DRY) {
  const raw = { raw: { width: W2, height: H2, channels: 4 }, limitInputPixels: false };
  for (const [name, w, q] of [["roofphoto.webp", W2, 80], ["roofphoto-low.webp", AREA.W, 76]]) {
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
