// South Bank's riverside parklands, read for src/world/southbank.js (which draws them by hand): the Grand Arbour's
// line, the Clem Jones Promenade and the river wall beside it, Streets Beach (the lagoon traced from the 2022 photo,
// the sand from OSM), the parklands' ponds, and the rainforest walk's planting. Writes
// public/data/cbd/southbank.json (local metres, x east, y south from the tile's north-west corner, as buildings.json)
// and data-raw/cbd/southbank-preview.png. Seconds. Run after cbd:build. Drawing only: the model's files are untouched.
//
// Sources: OpenStreetMap (the Arbour, the promenade, the beach, ponds, woods and paths; ODbL), the State's 2019 LiDAR
// DEM (the river wall: water is void in it) and the 2022 Brisbane CBD photo (the lagoon's water, which OSM doesn't
// map; CC BY-NC 4.0, read here, not shipped).
import fs from "fs";
import sharp from "sharp";
import { readOsm, wayCoords, areas } from "./osm.mjs";
import { toLocal, AREA } from "./area.mjs";
import { dem, RAW, OUT } from "./lidar.mjs";

const osm = readOsm(new URL("osm.xml", RAW));
const W1 = AREA.W, H1 = AREA.H;
const loc = c => c.map(p => toLocal(...p));
const flat = pts => pts.flatMap(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);
const BOX = [380, 1140, 1000, 2100];                 // the parklands, Victoria Bridge to the Goodwill Bridge
const inBox = ([x, y]) => x > BOX[0] && x < BOX[2] && y > BOX[1] && y < BOX[3];

// ---- Lines by name, chained end to end ----
function chain(name) {
  const ws = [...osm.ways.values()].filter(w => w.tags.name === name && !w.tags.tunnel);
  const parts = ws.map(w => ({ nds: w.nds.slice(), pts: loc(wayCoords(osm, w)) }));
  const out = [];
  while (parts.length) {
    let c = parts.shift(), grown = true;
    while (grown) {
      grown = false;
      for (let k = 0; k < parts.length; k++) {
        const p = parts[k], a = c.nds[0], b = c.nds[c.nds.length - 1];
        if (p.nds[0] === b) { c = { nds: c.nds.concat(p.nds.slice(1)), pts: c.pts.concat(p.pts.slice(1)) }; }
        else if (p.nds[p.nds.length - 1] === b) { c = { nds: c.nds.concat(p.nds.slice(0, -1).reverse()), pts: c.pts.concat(p.pts.slice(0, -1).reverse()) }; }
        else if (p.nds[p.nds.length - 1] === a) { c = { nds: p.nds.concat(c.nds.slice(1)), pts: p.pts.concat(c.pts.slice(1)) }; }
        else if (p.nds[0] === a) { c = { nds: p.nds.slice(1).reverse().concat(c.nds), pts: p.pts.slice(1).reverse().concat(c.pts) }; }
        else continue;
        parts.splice(k, 1); grown = true; break;
      }
    }
    out.push(c.pts);
  }
  return out;
}
// Clipped to the tile (a little inside its edge), resampled every `step` m.
function resample(pts, step) {
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const inTile = ([x, y]) => x > 2 && y > 2 && x < W1 - 2 && y < H1 - 2;
const runs = (pts, keep) => { const r = []; let cur = []; for (const p of pts) { if (keep(p)) cur.push(p); else if (cur.length) { r.push(cur); cur = []; } } if (cur.length) r.push(cur); return r.filter(c => c.length > 1); };

const arbour = chain("Grand Arbour").flatMap(c => runs(c, inTile));
const promenade = chain("Clem Jones Promenade").flatMap(c => runs(c, inTile));

// ---- The river wall: along the promenade every 3 m, the first water (void in the 2019 DEM, 3 squares running)
// to its river side; the wall's top is the DEM just inland of it ----
const Z = dem(2019);
const wet = (x, y) => { const z = zAt(x, y); return !(z === z) || z < 0.3; };
const zAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? NaN : Z[j * W1 + i]; };
const wall = [];
for (const line of promenade) {
  const s = resample(line, 3);
  // which side the river lies on: more void squares 12–20 m out on one side
  let left = 0, right = 0;
  for (let k = 1; k < s.length; k++) {
    const [ax, ay] = s[k - 1], [bx, by] = s[k], L = Math.hypot(bx - ax, by - ay) || 1, nx = -(by - ay) / L, ny = (bx - ax) / L;
    for (let d = 12; d <= 20; d += 2) { if (wet(bx + nx * d, by + ny * d)) left++; if (wet(bx - nx * d, by - ny * d)) right++; }
  }
  const sgn = left >= right ? 1 : -1, run = [];
  for (let k = 1; k < s.length; k++) {
    const [ax, ay] = s[k - 1], [bx, by] = s[k], L = Math.hypot(bx - ax, by - ay) || 1, nx = sgn * -(by - ay) / L, ny = sgn * (bx - ax) / L;
    // the water: three squares running that are void or below 0.3 m AHD (the DEM is flattened over the water near
    // the bank); the wall's lip: coming back from the water, the first square within 0.5 m of the promenade's level
    let hit = -1;
    for (let d = 1; d <= 22; d += 0.5) if ([0, 1, 2].every(e => wet(bx + nx * (d + e), by + ny * (d + e)))) { hit = d; break; }
    if (hit < 0) { if (run.length) wall.push(run.splice(0)); continue; }
    const z0 = zAt(bx, by);
    let lip = hit;
    for (let d = hit; d > 0.5; d -= 0.5) { const z = zAt(bx + nx * d, by + ny * d); if (z === z && z > z0 - 0.5) { lip = d + 0.3; break; } }
    run.push([bx + nx * lip, by + ny * lip, 0, nx, ny]);
  }
  if (run.length) wall.push(run);
}
// Smooth each run (the void's edge is ragged at 1 m) and drop short ones.
const walls = wall.filter(r => r.length >= 4).map(r => r.map((p, k) => {
  const w = r.slice(Math.max(0, k - 2), k + 3), m = i => w.reduce((a, q) => a + q[i], 0) / w.length;
  return [+m(0).toFixed(2), +m(1).toFixed(2), +m(3).toFixed(3), +m(4).toFixed(3)];
}));

// ---- Streets Beach: the lagoon's water from the photo (turquoise: pool water, which OSM doesn't map), the sand from
// OSM's beach areas, each at 0.5 m ----
const PH = new URL("photo-025.raw", RAW), fd = fs.openSync(PH, "r");
const LB = [600, 1620, 830, 1820], S2 = 2;           // lagoon box, 0.5 m squares
const lw = (LB[2] - LB[0]) * S2, lh = (LB[3] - LB[1]) * S2, row = Buffer.alloc(8000 * 3);
const water = new Uint8Array(lw * lh), rgb = new Uint8Array(lw * lh * 3);
for (let j = 0; j < lh; j++) {
  const py = Math.floor((LB[1] + (j + 0.5) / S2) * 4); fs.readSync(fd, row, 0, row.length, py * 8000 * 3);
  for (let i = 0; i < lw; i++) {
    let r = 0, g = 0, b = 0;
    for (let q = 0; q < 2; q++) { const px = Math.floor((LB[0] + (i + 0.25 + q * 0.5) / S2) * 4) * 3; r += row[px]; g += row[px + 1]; b += row[px + 2]; }
    r /= 2; g /= 2; b /= 2;
    rgb.set([r, g, b], (j * lw + i) * 3);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    // pool water: cyan to turquoise, bright, blue and green both well over red
    water[j * lw + i] = b > r + 7 && g > r + 5 && mx > 125 && (mx - mn) / mx > 0.05 ? 1 : 0;
  }
}
fs.closeSync(fd);
// Close small gaps (swimmers, glare), open specks, keep patches of 60 m² or more.
const morph = (m, r, on) => { const o = new Uint8Array(m.length); for (let j = 0; j < lh; j++) for (let i = 0; i < lw; i++) { let any = !on; for (let dj = -r; dj <= r && any !== on; dj++) for (let di = -r; di <= r; di++) { const a = i + di, b = j + dj; const v = a >= 0 && b >= 0 && a < lw && b < lh ? m[b * lw + a] : 0; if (on ? v : !v) { any = on; break; } } o[j * lw + i] = any ? 1 : 0; } return o; };
let wm = morph(morph(water, 2, true), 2, false);     // close
wm = morph(morph(wm, 1, false), 1, true);            // open
const seen = new Int32Array(lw * lh).fill(-1), keep = new Uint8Array(lw * lh);
for (let s = 0; s < lw * lh; s++) {
  if (!wm[s] || seen[s] >= 0) continue;
  const q = [s]; seen[s] = s; const cells = [];
  while (q.length) { const c = q.pop(); cells.push(c); const i = c % lw, j = (c / lw) | 0; for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { if (a < 0 || b < 0 || a >= lw || b >= lh) continue; const n = b * lw + a; if (wm[n] && seen[n] < 0) { seen[n] = s; q.push(n); } } }
  // the lagoon's two basins only (glass roofs nearby read as pool water too)
  const cx = cells.reduce((a, c) => a + c % lw, 0) / cells.length / S2 + LB[0], cy = cells.reduce((a, c) => a + ((c / lw) | 0), 0) / cells.length / S2 + LB[1];
  if (cells.length / (S2 * S2) >= 60 && cx > 670 && cx < 800 && cy > 1630 && cy < 1790) for (const c of cells) keep[c] = 1;
}
// The beach shelves into very pale shallow water: grow the water up to 12 m over squares still a little blue (not the
// sand, which is warm, and never into OSM's beach).
const beachRings = areas(osm, t => t.natural === "beach").map(a => loc(a.outer[0]));
const inPoly = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < r[i][0] + (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1])) c = !c; return c; };
{
  let front = []; for (let c = 0; c < lw * lh; c++) if (keep[c]) front.push(c);
  for (let it = 0; it < 12 * S2 && front.length; it++) {
    const nf = [];
    for (const c of front) {
      const i = c % lw, j = (c / lw) | 0;
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (a < 0 || b < 0 || a >= lw || b >= lh) continue;
        const n = b * lw + a; if (keep[n]) continue;
        const r = rgb[n * 3], g = rgb[n * 3 + 1], bl = rgb[n * 3 + 2], x = LB[0] + (a + 0.5) / S2, y = LB[1] + (b + 0.5) / S2;
        if (bl >= r + 3 && g >= r && Math.max(r, g, bl) > 150 && !beachRings.some(R => inPoly(x, y, R))) { keep[n] = 1; nf.push(n); }
      }
    }
    front = nf;
  }
  keep.set(morph(morph(keep, 2, true), 2, false));
}
// Trace the kept squares' edges into rings (half-metre squares, so scale), simplified.
function resampleRing(r, st) {
  const out = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / st));
    for (let t = 0; t < n; t++) out.push([a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n]);
  }
  return out;
}
function trace(mask, w, h, scale, ox, oy, tol, smooth = 1.5) {
  const has = c => mask[c] === 1, next = new Map(), key = (x, y) => y * (w + 1) + x;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = y * w + x; if (!has(c)) continue;
    if (y === 0 || !has(c - w)) next.set(key(x + 1, y), [x, y]);
    if (x === 0 || !has(c - 1)) next.set(key(x, y), [x, y + 1]);
    if (y === h - 1 || !has(c + w)) next.set(key(x, y + 1), [x + 1, y + 1]);
    if (x === w - 1 || !has(c + 1)) next.set(key(x + 1, y + 1), [x + 1, y]);
  }
  const rings = [];
  while (next.size) {
    const [k0, p0] = next.entries().next().value; next.delete(k0);
    const ring = [[k0 % (w + 1), Math.floor(k0 / (w + 1))]]; let p = p0;
    while (true) { ring.push(p); const k = key(p[0], p[1]); const q = next.get(k); if (!q) break; next.delete(k); p = q; }
    // Smooth curves, not stairs: the squares' edges resampled every 0.25 m and averaged along the ring over ±smooth
    // metres (twice), then Douglas–Peucker. Rounding the stairs' corners (Chaikin) left the mask's own steps.
    let pts = resampleRing(ring.map(([x, y]) => [ox + x / scale, oy + y / scale]), 0.25);
    const k = Math.max(1, Math.round(smooth / 0.25));
    for (let it = 0; it < 2 && pts.length > 2 * k + 2; it++) {
      const n = pts.length, o = [];
      for (let i = 0; i < n; i++) { let x = 0, y = 0; for (let d = -k; d <= k; d++) { const q = pts[((i + d) % n + n) % n]; x += q[0]; y += q[1]; } o.push([x / (2 * k + 1), y / (2 * k + 1)]); }
      pts = o;
    }
    pts = dp(pts, tol);
    let a = 0; for (let i = 0; i < pts.length; i++) { const p1 = pts[i], p2 = pts[(i + 1) % pts.length]; a += (p2[0] - p1[0]) * (p2[1] + p1[1]); }
    if (Math.abs(a / 2) >= 20) rings.push({ pts, area: a / 2 });
  }
  return rings;
}
function dp(pts, tol) {
  if (pts.length < 4) return pts;
  const keepI = new Uint8Array(pts.length); keepI[0] = keepI[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let m = -1, md = tol;
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > md) { md = d; m = i; } }
    if (m > 0) { keepI[m] = 1; st.push([a, m], [m, b]); }
  }
  return pts.filter((_, i) => keepI[i]);
}
const lagoon = trace(keep, lw, lh, S2, LB[0], LB[1], 0.08, 1.0).map(r => flat(r.pts));
// The sand: OSM's beach areas, grown up to 10 m over pale, warm, unsaturated squares that aren't water (OSM's
// outlines stop short of the water's edge, where the beach runs on into the shallows).
const sandM = new Uint8Array(lw * lh);
// Squares from the lagoon's water (4-way steps), for keeping the grown sand to the beach that shelves into the water.
const wd = new Int32Array(lw * lh).fill(1e9);
{ let f = []; for (let c = 0; c < lw * lh; c++) if (keep[c]) { wd[c] = 0; f.push(c); }
  while (f.length) { const nf = []; for (const c of f) { const i = c % lw, j = (c / lw) | 0; for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) { if (a < 0 || b < 0 || a >= lw || b >= lh) continue; const n = b * lw + a; if (wd[n] > wd[c] + 1) { wd[n] = wd[c] + 1; nf.push(n); } } } f = nf; } }
{
  let front = [];
  for (let j = 0; j < lh; j++) for (let i = 0; i < lw; i++) {
    const x = LB[0] + (i + 0.5) / S2, y = LB[1] + (j + 0.5) / S2;
    if (beachRings.some(R => inPoly(x, y, R))) { sandM[j * lw + i] = 1; front.push(j * lw + i); }
  }
  for (let it = 0; it < 10 * S2 && front.length; it++) {
    const nf = [];
    for (const c of front) {
      const i = c % lw, j = (c / lw) | 0;
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (a < 0 || b < 0 || a >= lw || b >= lh) continue;
        const n = b * lw + a; if (sandM[n] || keep[n]) continue;
        const r = rgb[n * 3], g = rgb[n * 3 + 1], bl = rgb[n * 3 + 2], mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
        if (mx > 160 && r >= bl - 6 && (mx - mn) / mx < 0.3 && wd[n] <= 8 * S2) { sandM[n] = 1; nf.push(n); }
      }
    }
    front = nf;
  }
  // and the strip it leaves against the water: a square within a metre of both
  const near = (m, c, r) => { const i = c % lw, j = (c / lw) | 0; for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < lw && b < lh && m[b * lw + a]) return true; } return false; };
  const add = [];
  for (let c = 0; c < lw * lh; c++) if (!sandM[c] && !keep[c] && near(sandM, c, 2) && near(keep, c, 2)) add.push(c);
  for (const c of add) sandM[c] = 1;
  sandM.set(morph(morph(sandM, 1, true), 1, false));
  // never on the Arbour's walk (4.4 m wide) or the edge just beside it
  const segD = (x, y, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - ax - t * dx, y - ay - t * dy); };
  for (let j = 0; j < lh; j++) for (let i = 0; i < lw; i++) {
    const c = j * lw + i; if (!sandM[c]) continue;
    const x = LB[0] + (i + 0.5) / S2, y = LB[1] + (j + 0.5) / S2;
    if (arbour.some(l => l.some((p, q) => q > 0 && segD(x, y, l[q - 1][0], l[q - 1][1], p[0], p[1]) < 3))) sandM[c] = 0;
  }
}
const sand = trace(sandM, lw, lh, S2, LB[0], LB[1], 0.08, 1.5).filter(r => r.area !== 0).map(r => flat(r.pts));
// The water's level: the DEM's most common height over the traced water (LiDAR does return off pool water, or it
// leaves a void there; the paving round it stands a little above).
const lz = [];
for (let j = 0; j < lh; j += 2) for (let i = 0; i < lw; i += 2) if (keep[j * lw + i]) { const z = zAt(LB[0] + i / S2, LB[1] + j / S2); if (z === z) lz.push(z); }
lz.sort((a, b) => a - b);
const lagoonLevel = lz.length ? +lz[Math.floor(lz.length * 0.3)].toFixed(2) : null;

const beach = areas(osm, t => t.natural === "beach").map(a => loc(a.outer[0])).filter(r => r.some(inBox)).map(flat);
const ponds = areas(osm, t => t.natural === "water" && t.water !== "river" && !t.amenity)
  .map(a => loc(a.outer[0])).filter(r => r.every(inBox) && r.every(([x, y]) => y > 1400)).map(flat);   // not the fountains at the Cultural Centre or the wheel's new ponds
const woods = areas(osm, t => t.natural === "wood" || t.natural === "scrub")
  .map(a => ({ name: a.tags.name || "", r: loc(a.outer[0]) })).filter(a => a.r.every(inBox) && a.r.every(([x, y]) => y > 1700)).map(a => flat(a.r));
// Paths through the woods (to keep the planting off them).
const paths = [];
for (const w of osm.ways.values()) {
  if (!/footway|path|pedestrian|steps|cycleway/.test(w.tags.highway || "")) continue;
  const c = wayCoords(osm, w); if (!c) continue;
  const L = loc(c); if (!L.some(([x, y]) => x > 700 && y > 1850 && x < 1000 && y < 2100)) continue;
  paths.push(flat(L));
}

const out = { v: 1, arbour: arbour.map(flat), promenade: promenade.map(flat), wall: walls.map(r => r.flat()), lagoon, lagoonLevel, beach, sand, ponds, woods, paths };
// What the photo traced (the lagoon's water, and the sand grown over it) is CC BY-NC like the photo, so it goes in
// lagoon.json; southbank.json keeps the OSM and LiDAR parts (ODbL). The page puts them back together (ui/panels.js).
fs.writeFileSync(new URL("southbank.json", OUT), JSON.stringify({ ...out, lagoon: undefined, lagoonLevel: undefined, sand: undefined }));
fs.writeFileSync(new URL("lagoon.json", OUT), JSON.stringify({
  sources: "Streets Beach's water and sand traced off the State of Queensland's Brisbane CBD 2022 orthophoto (the sand grown from OpenStreetMap's beach), with the water level from the State's 2019 LiDAR (tools/cbd/southbank.mjs)",
  licence: "CC BY-NC 4.0 (https://creativecommons.org/licenses/by-nc/4.0/): non-commercial use only. © State of Queensland; © OpenStreetMap contributors",
  lagoon, lagoonLevel, sand,
}));
console.log(`arbour ${arbour.map(a => a.length)} points, promenade ${promenade.length} lines, river wall ${walls.length} runs (${walls.reduce((n, r) => n + r.length, 0)} points), lagoon ${lagoon.length} rings (${trace(keep, lw, lh, S2, LB[0], LB[1], 0.25).map(r => Math.abs(r.area).toFixed(0)).join(", ")} m²) at ${lagoonLevel} m AHD (${lz.length} returns), ${beach.length} beaches, ${ponds.length} ponds, ${woods.length} woods, ${paths.length} paths`);
console.log(`southbank.json ${(fs.statSync(new URL("southbank.json", OUT)).size / 1024).toFixed(1)} KB`);

// ---- Preview over the photo, 1 m ----
const PB = [380, 1140, 1000, 2100], pw = PB[2] - PB[0], ph = PB[3] - PB[1], pv = Buffer.alloc(pw * ph * 3), prow = Buffer.alloc(8000 * 3), fd2 = fs.openSync(PH, "r");
for (let j = 0; j < ph; j++) { fs.readSync(fd2, prow, 0, prow.length, Math.floor((PB[1] + j + 0.5) * 4) * 8000 * 3); for (let i = 0; i < pw; i++) prow.copy(pv, (j * pw + i) * 3, Math.floor((PB[0] + i + 0.5) * 4) * 3, Math.floor((PB[0] + i + 0.5) * 4) * 3 + 3); }
fs.closeSync(fd2);
const pl = (r, col, w, close) => { const p = []; for (let i = 0; i < r.length; i += 2) p.push(`${(r[i] - PB[0]).toFixed(1)},${(r[i + 1] - PB[1]).toFixed(1)}`); return `<${close ? "polygon" : "polyline"} fill="none" stroke="${col}" stroke-width="${w}" points="${p.join(" ")}"/>`; };
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}">`;
for (const r of out.arbour) svg += pl(r, "#ff00ff", 1.5);
for (const r of out.promenade) svg += pl(r, "#00ffff", 1);
for (const r of out.wall) { const q = []; for (let i = 0; i < r.length; i += 4) q.push(r[i], r[i + 1]); svg += pl(q, "#ff3030", 1.5); }
for (const r of out.lagoon) svg += pl(r, "#0030ff", 1.5, true);
for (const r of out.sand) svg += pl(r, "#ff9000", 1, true);
for (const r of out.ponds) svg += pl(r, "#2060ff", 1, true);
for (const r of out.woods) svg += pl(r, "#00ff40", 1, true);
svg += "</svg>";
await sharp(pv, { raw: { width: pw, height: ph, channels: 3 } }).composite([{ input: Buffer.from(svg) }]).png().toFile(new URL("southbank-preview.png", RAW).pathname.replace(/^\/([A-Z]:)/, "$1"));
