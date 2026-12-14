// What the 2019 LiDAR and the 2022 aerial photo show of each building's walls, for its facade only (city.js; the
// model never reads these). Run after cbd:build and cbd:roofs, then run both again so build.mjs folds the results
// into buildings.json: npm run cbd:walls. About 3 minutes the first time (the LiDAR tiles are read once and the
// wall points cached), seconds after.
//
// Writes data-raw/cbd/facade-measured.json, by OSM element (tiers count toward their outline):
//   gs   glass share, 0–1, from how few LiDAR returns its walls give back. Laser pulses that strike concrete, stone or
//        brick return; glass and polished cladding mostly mirror them away. So per wall, the returns within 0.75 m
//        of the wall line per 100 m² of wall that is open to the sky's view (above any neighbour standing within
//        2.5 m of it, and above the street's first 5 m of awnings, trees and signs); the building's figure is the
//        75th percentile over its walls, weighted by area (walls running along a flight line catch fewer pulses, so
//        the well-scanned walls decide). Checked against Commons photos of 14 towers: reflective curtain walls give
//        6–40 (111 Eagle, Riparian Plaza, AMP Place, State Law, Brisbane Club Tower, Waterfront Place, Skytower),
//        concrete and stone 120–250 (Riverside Centre, Sofitel, HSBC). A reading, not a survey: sunshades, fins and
//        balcony rails return pulses too, so a glass tower behind louvres reads as solid. Only for walls 15 m or
//        more tall with 300 m² open; lower buildings keep the rule by type.
//   st   storey height, m, where the wall returns bunch at a regular spacing (slab edges and spandrels return,
//        glass between them doesn't): the height histogram's autocorrelation peak between 2.6 and 6 m, kept when it
//        stands at 0.6 of the zero-lag value or more; the shortest lag within 0.85 of the best is taken, so two
//        storeys aren't read as one.
//   wc   wall colour, "#rrggbb", from the 2022 photo where a tall building's walls show. The photo is
//        orthorectified to the ground, not to roofs, so a tower's roof lies shifted away from the camera and the
//        wall facing the camera shows between its footprint and the shifted roof. The shift is found per building
//        (the mosaic takes buildings from different frames): the outline moved to where its edges match the
//        photo's edges best, kept when that match is 2.5 times the median one. The colour is the median of the
//        uncovered strip's pixels (its upper two thirds, not green, not in deep shade), over walls 1.5 m or more
//        wide in the photo and facing the sun (found from the shadows: the photo was taken with the sun in the
//        east), at least 20 m tall. Photo: © State of Queensland, CC BY-NC 4.0.
// and data-raw/cbd/facade-measured.csv: every building measured, with the figures behind each value.
import fs from "fs";
import crypto from "crypto";
import sharp from "sharp";
import { createLazPerf } from "laz-perf";
import { AREA } from "./area.mjs";
import { strokeLine, fillRings, pointInRings } from "./raster.mjs";
import { gda94to2020Shift, W1, H1, RAW, OUT } from "./lidar.mjs";

const BPATH = new URL("buildings.json", OUT), bbuf = fs.readFileSync(BPATH), B = JSON.parse(bbuf);
const IDS = JSON.parse(fs.readFileSync(new URL("building-ids.json", RAW)));
const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN;
const drawn = (b, k) => !b.hidden && !b.open;
const owner = k => B[k].of != null ? B[k].of : k;          // tiers count toward their outline

// ---- Walls: each outer edge of each drawn piece, with its outward normal ----
function wallsOf(b) {
  const out = [];
  for (const r of b.rings.slice(0, b.n || 1)) {
    const n = r.length / 2; let a = 0;
    for (let e = 0; e < n; e++) a += r[2 * e] * r[2 * ((e + 1) % n) + 1] - r[2 * ((e + 1) % n)] * r[2 * e + 1];
    const sg = a > 0 ? 1 : -1;
    for (let e = 0; e < n; e++) {
      const ax = r[2 * e], ay = r[2 * e + 1], bx = r[2 * ((e + 1) % n)], by = r[2 * ((e + 1) % n) + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 0.3) continue;
      out.push({ ax, ay, bx, by, L, nx: sg * (by - ay) / L, ny: -sg * (bx - ax) / L });
    }
  }
  return out;
}
function nearestWall(W, x, y) {
  let best = null, bd = Infinity;
  for (const w of W) {
    const dx = w.bx - w.ax, dy = w.by - w.ay, t = Math.max(0, Math.min(1, ((x - w.ax) * dx + (y - w.ay) * dy) / (w.L * w.L)));
    const e = Math.hypot(x - w.ax - t * dx, y - w.ay - t * dy); if (e < bd) { bd = e; best = w; }
  }
  return best;
}

// ---- LiDAR points near walls (classes 1 unclassified and 6 building), cached ----
// Per point: piece index, x, y (local m), z (m AHD), signed distance to the piece's outline (+ outside).
const PCACHE = new URL("wall-points.bin", RAW), HASH = crypto.createHash("sha1").update(bbuf).digest("hex").slice(0, 16);
async function wallPoints() {
  if (fs.existsSync(PCACHE)) {
    const b = fs.readFileSync(PCACHE);
    if (b.subarray(0, 16).toString() === HASH) return new Float32Array(b.buffer.slice(b.byteOffset + 16, b.byteOffset + b.length));
    console.log("buildings.json has changed since the wall points were cached: reading the LiDAR again");
  }
  const head = new Int32Array(W1 * H1).fill(-1), nxt = [], who = [];
  B.forEach((b, k) => {
    if (!drawn(b)) return;
    for (const r of b.rings.slice(0, b.n || 1)) strokeLine([...r, r[0], r[1]], 3.2, W1, H1, 1, (i, j) => {
      const c = j * W1 + i; if (head[c] >= 0 && who[head[c]] === k) return; nxt.push(head[c]); who.push(k); head[c] = who.length - 1;
    });
  });
  const sdist = (b, x, y) => {
    let d = Infinity;
    for (const r of b.rings.slice(0, b.n || 1)) { const n = r.length / 2; for (let k = 0; k < n; k++) {
      const ax = r[2 * k], ay = r[2 * k + 1], dx = r[2 * ((k + 1) % n)] - ax, dy = r[2 * ((k + 1) % n) + 1] - ay, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)); d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy)); } }
    return pointInRings(x, y, b.rings) ? -d : d;
  };
  const LIDAR = new URL("lidar/", RAW), files = fs.readdirSync(LIDAR).filter(f => /\.laz$/i.test(f));
  if (!files.length) { console.log("no .laz files in data-raw/cbd/lidar/: order the Brisbane 2019 point cloud from ELVIS"); process.exit(2); }
  const [dE, dN] = gda94to2020Shift(AREA.E0 + AREA.W / 2, AREA.N0 + AREA.H / 2);
  const L = await createLazPerf();
  let out = new Float32Array(1 << 23), no = 0;
  for (const f of files) {
    const t0 = performance.now(), buf = fs.readFileSync(new URL(f, LIDAR)), v = new DataView(buf.buffer, buf.byteOffset);
    const fmt = v.getUint8(104) & 0x3f, sc = [131, 139, 147].map(o => v.getFloat64(o, true)), of = [155, 163, 171].map(o => v.getFloat64(o, true));
    const clsAt = fmt >= 6 ? 16 : 15, clsMask = fmt >= 6 ? 0xff : 0x1f;
    const ptr = L._malloc(buf.length); L.HEAPU8.set(buf, ptr);
    const zip = new L.LASZip(); zip.open(ptr, buf.length);
    const n = zip.getCount(), len = zip.getPointLength(), pp = L._malloc(len);
    let kept = 0;
    for (let k = 0; k < n; k++) {
      zip.getPoint(pp);
      const dv = new DataView(L.HEAPU8.buffer, pp, len), cls = dv.getUint8(clsAt) & clsMask;
      if (cls !== 1 && cls !== 6) continue;
      const x = dv.getInt32(0, true) * sc[0] + of[0] + dE - AREA.E0, y = AREA.N0 + AREA.H - (dv.getInt32(4, true) * sc[1] + of[1] + dN);
      const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= W1 || j >= H1) continue;
      let h = head[j * W1 + i]; if (h < 0) continue;
      const z = dv.getInt32(8, true) * sc[2] + of[2];
      let best = -1, bd = Infinity;
      for (; h >= 0; h = nxt[h]) {
        const b = B[who[h]]; if (z < b.base + (b.mh || 0) + 0.5 || z > b.base + b.h - 1) continue;
        const d = sdist(b, x, y); if (Math.abs(d) < Math.abs(bd)) { bd = d; best = who[h]; }
      }
      if (best < 0 || Math.abs(bd) > 3) continue;
      if (no + 5 > out.length) { const o2 = new Float32Array(out.length * 2); o2.set(out); out = o2; }
      out[no++] = best; out[no++] = x; out[no++] = y; out[no++] = z; out[no++] = bd; kept++;
    }
    zip.delete(); L._free(pp); L._free(ptr);
    console.log(`${f}: ${(n / 1e6).toFixed(1)}M points, ${kept} by walls, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  }
  const pts = out.slice(0, no);
  fs.writeFileSync(PCACHE, Buffer.concat([Buffer.from(HASH), Buffer.from(pts.buffer)]));
  return pts;
}

// The highest roof (m AHD) over each 1 m square, of every drawn piece: what stands in front of a wall.
const tops = new Float32Array(W1 * H1).fill(-Infinity);
B.forEach((b, k) => { if (!drawn(b)) return; const t = b.base + b.h; fillRings(b.rings, W1, H1, 1, (x, y) => { const c = y * W1 + x; if (tops[c] < t) tops[c] = t; }); });
const topAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? -Infinity : tops[j * W1 + i]; };

// ---- Glass share and storey height from the wall points ----
const P = await wallPoints(), F = 5, NP = P.length / F;
const byPiece = new Map();
for (let i = 0; i < NP; i++) { const k = P[i * F]; if (!byPiece.has(k)) byPiece.set(k, []); byPiece.get(k).push(i); }
const lidar = new Map();                      // outline index → { walls: [{ area, n }], zs: [] }
B.forEach((b, k) => {
  if (!drawn(b)) return;
  const W = wallsOf(b), top = b.base + b.h - 1.5;
  for (const w of W) {
    // open from the highest neighbour roof 2.5 m out (three samples) or 5 m over the base, to 1.5 m under the roof
    let nb = -Infinity;
    for (const t of [0.2, 0.5, 0.8]) nb = Math.max(nb, topAt(w.ax + (w.bx - w.ax) * t + w.nx * 2.5, w.ay + (w.by - w.ay) * t + w.ny * 2.5));
    w.lo = Math.max(nb, b.base + (b.mh || 0) + 5, b.base + 5); w.hi = top; w.n = 0;
  }
  const o = owner(k); if (!lidar.has(o)) lidar.set(o, { walls: [], zs: [] });
  const rec = lidar.get(o);
  for (const i of byPiece.get(k) || []) {
    const x = P[i * F + 1], y = P[i * F + 2], z = P[i * F + 3], d = P[i * F + 4];
    if (Math.abs(d) > 0.75) continue;
    const w = nearestWall(W, x, y);
    if (z >= w.lo && z <= w.hi) { w.n++; rec.zs.push(z - b.base); }
  }
  for (const w of W) if (w.L >= 4 && w.hi - w.lo >= 10) rec.walls.push({ area: w.L * (w.hi - w.lo), n: w.n });
});
function glassShare(rec) {
  const ws = rec.walls.map(w => ({ ...w, v: w.n / w.area * 100 })).sort((a, c) => a.v - c.v);
  const tot = ws.reduce((s, w) => s + w.area, 0);
  if (tot < 300) return null;
  let acc = 0; for (const w of ws) { acc += w.area; if (acc >= 0.75 * tot) return { dens: w.v, area: tot }; }
  return null;
}
// returns per 100 m² → glass share: 25 or fewer reads as a reflective curtain wall (0.95), 150 or more as solid walls
// with windows (0.25), linear between.
const shareOf = dens => Math.round(Math.min(0.95, Math.max(0.25, 0.95 - 0.7 * (dens - 25) / 125)) * 100) / 100;
function storey(zs) {
  if (zs.length < 400) return null;
  let top = 0; for (const z of zs) if (z > top) top = z; const bins = Math.ceil(top / 0.1) + 2, h = new Float64Array(bins);
  for (const z of zs) { const i = Math.round(z / 0.1); if (i >= 0 && i < bins) h[i]++; }
  const m = h.reduce((a, c) => a + c, 0) / bins; for (let i = 0; i < bins; i++) h[i] -= m;
  const ac = l => { let s = 0; for (let i = 0; i + l < bins; i++) s += h[i] * h[i + l]; return s / (bins - l); };
  const a0 = ac(0), v = []; for (let l = 26; l <= 60; l++) v.push([l, ac(l) / a0]);
  const best = Math.max(...v.map(x => x[1]));
  if (best < 0.6) return { q: best };
  const pick = v.find(([l, s], i) => s >= 0.85 * best && (i === 0 || s >= v[i - 1][1]) && (i === v.length - 1 || s >= v[i + 1][1]));
  if (!pick) return { q: best };
  return { st: Math.round(pick[0]) / 10, q: best };
}

// ---- Wall colour from the photo ----
const PX = 4, WP = AREA.W * PX, HP = AREA.H * PX, PCACHE2 = new URL("photo-025.raw", RAW);
let rgb;
if (fs.existsSync(PCACHE2) && fs.statSync(PCACHE2).size === WP * HP * 3) rgb = fs.readFileSync(PCACHE2);
else {
  const tiles = [], rows = Math.ceil(AREA.H / 500), cols = Math.ceil(AREA.W / 500);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const f = new URL(`photo/r${r}c${c}.jpg`, RAW);
    if (!fs.existsSync(f)) { console.log(`missing ${f.pathname}: run npm run cbd:fetch photo`); process.exit(2); }
    tiles.push({ input: fs.readFileSync(f), left: c * 2000, top: r * 2000 });
  }
  const big = await sharp({ create: { width: cols * 2000, height: rows * 2000, channels: 3, background: "#000" }, limitInputPixels: false }).composite(tiles).raw().toBuffer({ resolveWithObject: true });
  rgb = await sharp(big.data, { raw: big.info, limitInputPixels: false }).extract({ left: 0, top: 0, width: WP, height: HP }).removeAlpha().raw().toBuffer();
  fs.writeFileSync(PCACHE2, rgb);
}
const W2 = AREA.W * 2, H2 = AREA.H * 2, L2 = new Float32Array(W2 * H2);   // luminance at 0.5 m
for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
  let s = 0; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const p = ((2 * y + j) * WP + 2 * x + i) * 3; s += 0.3 * rgb[p] + 0.59 * rgb[p + 1] + 0.11 * rgb[p + 2]; }
  L2[y * W2 + x] = s / 4;
}
const lum = (x, y) => { const i = Math.round(x * 2), j = Math.round(y * 2); return i < 1 || j < 1 || i >= W2 - 1 || j >= H2 - 1 ? NaN : L2[j * W2 + i]; };
const pix = (x, y) => { const i = Math.floor(x * PX), j = Math.floor(y * PX); if (i < 0 || j < 0 || i >= WP || j >= HP) return null; const p = (j * WP + i) * 3; return [rgb[p], rgb[p + 1], rgb[p + 2]]; };

// The sun's bearing, from where tall buildings' shadows fall (dark pixels 0.5–0.9 of their height away).
const sun = (() => {
  const acc = new Float64Array(72);
  B.forEach(b => {
    if (b.hidden || b.open || b.part || b.h < 60) return;
    const r = b.rings[0]; let cx = 0, cy = 0; for (let i = 0; i < r.length; i += 2) { cx += r[i]; cy += r[i + 1]; } cx /= r.length / 2; cy /= r.length / 2;
    const row = [];
    for (let a = 0; a < 72; a++) { const th = a * 5 * Math.PI / 180; let s = 0, n = 0; for (let d = b.h * 0.5; d < b.h * 0.9; d += 2) { const v = lum(cx + Math.sin(th) * d, cy - Math.cos(th) * d); if (v === v) { s += v < 50; n++; } } row.push(n ? s / n : 0); }
    const m = row.reduce((a, c) => a + c, 0) / 72; row.forEach((v, a) => acc[a] += v - m);
  });
  const shadow = acc.indexOf(Math.max(...acc)) * 5, bearing = (shadow + 180) % 360, t = bearing * Math.PI / 180;
  console.log(`photo: shadows fall toward ${shadow}°, so the sun stood at ${bearing}°`);
  return { x: Math.sin(t), y: -Math.cos(t) };                 // local axes: x east, y south
})();

function samples(b) {
  const out = [];
  for (const w of wallsOf(b)) for (let s = 0.25; s < w.L; s += 0.5) out.push([w.ax + (w.bx - w.ax) * s / w.L, w.ay + (w.by - w.ay) * s / w.L, w.nx, w.ny]);
  return out;
}
function edgeScore(S, dx, dy) {
  let s = 0, m = 0;
  for (const [x, y, nx, ny] of S) { const a = lum(x + dx + nx * 0.75, y + dy + ny * 0.75), c = lum(x + dx - nx * 0.75, y + dy - ny * 0.75); if (a === a && c === c) { s += Math.abs(a - c); m++; } }
  return m > S.length * 0.6 ? s / m : 0;
}
function displacement(b) {
  const S = samples(b), R = Math.min(90, 0.45 * b.h);
  let best = [0, 0, 0]; const all = [];
  for (const step of [2, 0.5, 0.25]) {
    const [cx, cy] = step === 2 ? [0, 0] : [best[0], best[1]], span = step === 2 ? R : step * 6;
    for (let dy = cy - span; dy <= cy + span; dy += step) for (let dx = cx - span; dx <= cx + span; dx += step) {
      if (Math.hypot(dx, dy) > R || Math.hypot(dx, dy) < 2) continue;
      const s = edgeScore(S, dx, dy); if (step === 2) all.push(s);
      if (s > best[2]) best = [dx, dy, s];
    }
  }
  all.sort((a, c) => a - c);
  return { dx: best[0], dy: best[1], conf: best[2] / (q(all, 0.5) || 1) };
}
const photo = new Map();                       // outline index → { px: [[r, g, b], ...], walls, conf }
B.forEach((b, k) => {
  if (!drawn(b) || b.h - (b.mh || 0) < 20) return;
  const d = displacement(b);
  if (d.conf < 2.5) return;
  const hr = b.h, t0 = Math.max(0.33, (b.mh || 0) / hr);       // the upper two thirds of the wall, and above its podium
  const o = owner(k); if (!photo.has(o)) photo.set(o, { px: [], walls: 0, conf: d.conf });
  const rec = photo.get(o);
  for (const w of wallsOf(b)) {
    const vis = -(w.nx * d.dx + w.ny * d.dy), lit = w.nx * sun.x + w.ny * sun.y;
    if (w.L < 4 || vis < 1.5 || lit < 0.25) continue;
    rec.walls++;
    for (let s = 0.1; s <= 0.9; s += 0.5 / w.L) for (let t = t0; t <= 0.95; t += 0.25 / Math.hypot(d.dx, d.dy)) {
      const x = w.ax + (w.bx - w.ax) * s + t * d.dx, y = w.ay + (w.by - w.ay) * s + t * d.dy;
      if (topAt(x, y) > b.base + b.h + 3) continue;               // a taller neighbour in front
      const c = pix(x, y); if (!c) continue;
      const [r, g, bl] = c, l = 0.3 * r + 0.59 * g + 0.11 * bl;
      if (l < 45 || (2 * g - r - bl) / (r + g + bl + 1) > 0.08) continue;   // deep shade, trees
      rec.px.push(c);
    }
  }
});
const hex = c => "#" + c.map(v => Math.round(v).toString(16).padStart(2, "0")).join("");

// ---- Results, by OSM element ----
const res = {}, rows = [["index", "osm", "name", "height", "gs", "returns_per_100m2", "open_wall_m2", "storey", "storey_q", "wall_colour", "photo_pixels", "photo_walls"]];
const n = { gs: 0, st: 0, wc: 0 };
B.forEach((b, k) => {
  if (b.of != null) return;
  const id = IDS[k]; if (!id) return;
  const L = lidar.get(k), Ph = photo.get(k), r = {};
  const g = L && glassShare(L), s = L && storey(L.zs);
  if (g) { r.gs = shareOf(g.dens); n.gs++; }
  if (s?.st) { r.st = s.st; n.st++; }
  if (Ph && Ph.px.length >= 60) {
    const ch = [0, 1, 2].map(i => q(Ph.px.map(p => p[i]).sort((a, c) => a - c), 0.5));
    r.wc = hex(ch); n.wc++;
  }
  if (Object.keys(r).length) res[id] = r;
  if (g || s || Ph) rows.push([k, id, JSON.stringify(b.name || ""), b.top || b.h, r.gs ?? "", g ? g.dens.toFixed(1) : "", g ? g.area.toFixed(0) : "", r.st ?? "", s ? s.q.toFixed(2) : "", r.wc ?? "", Ph ? Ph.px.length : "", Ph ? Ph.walls : ""]);
});
fs.writeFileSync(new URL("facade-measured.json", RAW), JSON.stringify(res));
fs.writeFileSync(new URL("facade-measured.csv", RAW), rows.map(r => r.join(",")).join("\n"));
console.log(`facade-measured.json: ${Object.keys(res).length} buildings; glass share ${n.gs}, storey ${n.st}, wall colour ${n.wc}. Now run cbd:build and cbd:roofs again.`);
