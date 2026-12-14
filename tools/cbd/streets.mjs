// The CBD's drawn street layout, for the ground shader only (the model never sees it): carriageways from
// OpenStreetMap centrelines at their kerb-to-kerb width (roads.mjs), kerb returns rounded at corners,
// footpaths out to the building line, pedestrian malls and park paths. Written as distance fields, so the
// page draws crisp, anti-aliased kerbs at any zoom from a 1 m texture.
//
//   public/data/cbd/streets.webp  1 m, RGB, lossless, north up, the tile's exact box (no alpha: browsers may
//                                 premultiply it, which would wreck the data in the other channels):
//     R  signed distance to the kerb line, −4 … +12 m (inside the carriageway negative), (d + 4) / 16 × 255
//     G  signed distance to the edge of footpath and paved paths, −4 … +4 m, (d + 4) / 8 × 255
//     B  asphalt tone 64–255 (each street a little lighter or darker, blurred over 8 m); 0 on railway
//        corridors at grade, which the shader leaves as they are (tracks are a separate job)
//
// Rules (computed at 0.5 m, averaged to 1 m):
//   - carriageways: every drivable way not in a tunnel or on a bridge (bridges are drawn as decks), stroked at
//     half its kerb-to-kerb width, distances exact from the centrelines; then closed by 3 m (dilate, erode),
//     which rounds kerb returns at corners and fills medians narrower than 6 m;
//   - footpaths: within 3 m of the kerb, or anywhere between the kerb and a building less than 11 m away
//     (CBD footpaths run to the building line); plus pedestrian streets and areas (malls, plazas), and
//     footways, cycleways and paths at 2.5 m (sidewalks mapped as their own ways at 3 m);
//   - none of it on the river or on railway corridors (railway=rail or light_rail, 7 m wide).
//
//   public/data/cbd/kerbmarks.json  Council's kerbside markings (Parking_Line_locations, fetch.mjs parking; CC BY
//     4.0, © Brisbane City Council) laid on this kerb: `y` yellow lines (no stopping, loading, bus, taxi and other
//     zones) 0.3 m inside it, `bays` stretches of parallel parking (Council maps these as one line along the kerb;
//     the paint is T marks every bay), on the kerb line, each polyline turned so the road lies to its right
//     (x east, y south). Council's kerbs are surveyed and these OSM-width kerbs are not, so lines are resampled
//     every 2 m and each point moved along the distance field's gradient; points more than 4 m from this kerb
//     (or that won't settle) are dropped, splitting the line. Motorcycle, angle and accessible bays are left out.
import fs from "fs";
import sharp from "sharp";
import { AREA } from "./area.mjs";
import { readOsm, areas, wayCoords } from "./osm.mjs";
import { fillRings, strokeLine } from "./raster.mjs";
import { carriageway, underBridge } from "./roads.mjs";
import { toLocal } from "./area.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const P = 0.5, W = AREA.W / P, H = AREA.H / P, N = W * H;
const osm = readOsm(new URL("osm.xml", RAW));
const local = c => { const out = []; for (const [lon, lat] of c) out.push(...toLocal(lon, lat)); return out; };
const atGrade = underBridge(osm, wayCoords, toLocal);   // covered ways under a bridge are streets (roads.mjs)
const off = (t, id) => (t.tunnel && t.tunnel !== "no") || ((+t.layer < 0 || t.covered === "yes") && !atGrade.has(id));
const bridge = t => t.bridge && t.bridge !== "no";

// ---- Squared Euclidean distance transform (Felzenszwalb & Huttenlocher), in pixels ----
const INF = 1e20;
function edt1(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s;
    do { const p = v[k]; s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + f[p]; }
}
// Distance (m) from each pixel to the nearest pixel where mask is 1.
function distTo(mask) {
  const g = new Float64Array(N), n = Math.max(W, H);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let p = 0; p < N; p++) g[p] = mask[p] ? 0 : INF;
  for (let i = 0; i < W; i++) {
    for (let j = 0; j < H; j++) f[j] = g[j * W + i];
    edt1(f, H, d, v, z);
    for (let j = 0; j < H; j++) g[j * W + i] = d[j];
  }
  const out = new Float32Array(N);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) f[i] = g[j * W + i];
    edt1(f, W, d, v, z);
    for (let i = 0; i < W; i++) out[j * W + i] = Math.sqrt(d[i]) * P;
  }
  return out;
}
// Signed distance (m) to the edge of mask: negative inside.
function sdf(mask) {
  const inv = new Uint8Array(N); for (let p = 0; p < N; p++) inv[p] = mask[p] ? 0 : 1;
  const a = distTo(mask), b = distTo(inv), out = new Float32Array(N);
  for (let p = 0; p < N; p++) out[p] = mask[p] ? -(b[p] - P / 2) : a[p] - P / 2;
  return out;
}

// ---- Masks ----
const grid = fs.readFileSync(new URL("grid.bin", OUT)), GX = AREA.W / AREA.DX, GY = AREA.H / AREA.DX;
const kind = grid.subarray(GX * GY * 2, GX * GY * 3);
const river = new Uint8Array(N);
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (kind[Math.floor(j * P / AREA.DX) * GX + Math.floor(i * P / AREA.DX)] === 1) river[j * W + i] = 1;

// Separable box blur, twice (about a Gaussian), radius in pixels.
function blur(a, rad) {
  const tmp = new Float32Array(N);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < H; j++) { let s = 0; const row = j * W;
      for (let i = -rad; i < W; i++) { if (i + rad < W) s += a[row + i + rad]; if (i - rad - 1 >= 0) s -= a[row + i - rad - 1]; if (i >= 0) tmp[row + i] = s / (2 * rad + 1); } }
    for (let i = 0; i < W; i++) { let s = 0;
      for (let j = -rad; j < H; j++) { if (j + rad < H) s += tmp[(j + rad) * W + i]; if (j - rad - 1 >= 0) s -= tmp[(j - rad - 1) * W + i]; if (j >= 0) a[j * W + i] = s / (2 * rad + 1); } }
  }
}
// Exact signed distance (m) to a union of tubes around polylines, { pts, hw }, clamped above at hi. Computed
// from the lines themselves, not a pixel mask, so straight kerbs come out straight (a mask's staircase made
// half-metre jogs every few metres on streets a few degrees off the grid).
function tubes(list, hi = 12) {
  const f = new Float32Array(N).fill(hi);
  for (const { pts, hw: hw0, hws } of list) for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], ay = pts[k + 1], bx = pts[k + 2], by = pts[k + 3], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
    const hA = hws ? hws[k / 2] : hw0, hB = hws ? hws[k / 2 + 1] : hw0, m = Math.max(hA, hB) + hi;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - m) / P)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx) + m) / P));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - m) / P)), j1 = Math.min(H - 1, Math.floor((Math.max(ay, by) + m) / P));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = (i + 0.5) * P, py = (j + 0.5) * P;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
      const ex = ax + t * dx - px, ey = ay + t * dy - py, d = Math.sqrt(ex * ex + ey * ey) - (hA + (hB - hA) * t), q = j * W + i;
      if (d < f[q]) f[q] = d;
    }
  }
  return f;
}

const rail = new Uint8Array(N), road = new Uint8Array(N), mall = new Uint8Array(N);
const toneSum = new Float32Array(N), toneN = new Float32Array(N);
const DRIVE = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
  "service", "busway", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]);
let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const roadLines = [], pathLines = [];
for (const w of osm.ways.values()) {
  const t = w.tags, hw = t.highway;
  if (off(t, w.id) || bridge(t)) continue;
  if ((t.railway === "rail" || t.railway === "light_rail")) {
    const c = wayCoords(osm, w); if (c) strokeLine(local(c), 3.5, W, H, P, (i, j) => { rail[j * W + i] = 1; });
    continue;
  }
  if (!hw || t.area === "yes") continue;
  const c = wayCoords(osm, w); if (!c) continue;
  const pts = local(c);
  if (DRIVE.has(hw) && !(hw === "service" && t.service && t.service !== "alley")) {
    const { k } = carriageway(t), tone = 0.35 + rnd() * 0.3 + (hw.startsWith("motorway") || hw.startsWith("trunk") ? 0.15 : 0);
    roadLines.push({ pts, hw: k / 2, ends: [w.nds[0], w.nds[w.nds.length - 1]] });
    strokeLine(pts, k / 2 + 1, W, H, P, (i, j) => { const p = j * W + i; road[p] = 1; toneSum[p] += tone; toneN[p]++; });
  } else if (hw === "pedestrian") pathLines.push({ pts, hw: 4 });
  else if (["footway", "cycleway", "path", "steps", "corridor"].includes(hw) && t.footway !== "crossing")
    pathLines.push({ pts, hw: t.footway === "sidewalk" ? 1.5 : 1.25 });
}
// A road bridge that starts at grade (an end on an at-grade road's node) carries the carriageway on under its first
// 8 m, so the street's kerb runs on beside the ramp instead of returning round its end.
{
  const gradeNodes = new Set();
  for (const w of osm.ways.values()) {
    const t = w.tags;
    if (!off(t, w.id) && !bridge(t) && DRIVE.has(t.highway)) for (const id of w.nds) gradeNodes.add(id);
  }
  for (const w of osm.ways.values()) {
    const t = w.tags;
    if (!bridge(t) || !DRIVE.has(t.highway) || (t.tunnel && t.tunnel !== "no")) continue;
    const c = wayCoords(osm, w); if (!c) continue;
    const pts = local(c), { k } = carriageway(t);
    for (const [e, sgn] of [[0, 1], [w.nds.length - 1, -1]]) {
      if (!gradeNodes.has(w.nds[e])) continue;
      const out = [pts[2 * e], pts[2 * e + 1]];
      let left = 8;
      for (let i = e; left > 0 && i + sgn >= 0 && i + sgn < w.nds.length; i += sgn) {
        const x0 = pts[2 * i], y0 = pts[2 * i + 1], x1 = pts[2 * (i + sgn)], y1 = pts[2 * (i + sgn) + 1], d = Math.hypot(x1 - x0, y1 - y0);
        const f = Math.min(1, left / d); out.push(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f); left -= d;
      }
      const tone = 0.5;
      roadLines.push({ pts: out, hw: k / 2 });
      strokeLine(out, k / 2 + 1, W, H, P, (i, j) => { const p = j * W + i; road[p] = 1; toneSum[p] += tone; toneN[p]++; });
    }
  }
}
for (const a of areas(osm, t => (t.highway === "pedestrian" && t.area === "yes") || t["area:highway"] === "pedestrian"))
  fillRings([...a.outer, ...a.inner].map(local), W, H, P, (i, j) => { mall[j * W + i] = 1; });
const wet = new Uint8Array(N); for (let p = 0; p < N; p++) wet[p] = river[p] || rail[p] ? 1 : 0;
const dWet = sdf(wet);                           // negative on river and railway corridors

// Kerb line: the exact union of carriageway tubes, with kerb returns rounded at corners by closing it by 3 m.
// Closing needs a distance transform (pixels), so it is used only where it moves the kerb by more than the
// pixel error (fillets at corners and filled medians); straight kerbs keep the exact distance.
// Where one street runs on into another of a different width (a node that ends exactly two carriageways, meeting
// within 37° of straight), both ease to their mean width at the join over up to 20 m, so the kerb flares
// instead of stepping. Lines are cut into steps of at most 2 m to carry the width.
{
  const at = new Map();
  roadLines.forEach((r, li) => r.ends && r.ends.forEach((id, e) => { if (!at.has(id)) at.set(id, []); at.get(id).push([li, e]); }));
  const dense = r => {
    if (r.hws) return;
    const p = r.pts, out = [p[0], p[1]];
    for (let k = 0; k + 3 < p.length; k += 2) {
      const n = Math.max(1, Math.ceil(Math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1]) / 2));
      for (let q = 1; q <= n; q++) out.push(p[k] + (p[k + 2] - p[k]) * q / n, p[k + 1] + (p[k + 3] - p[k + 1]) * q / n);
    }
    r.pts = out; r.hws = new Float32Array(out.length / 2).fill(r.hw);
    r.s = [0]; for (let k = 2; k < out.length; k += 2) r.s.push(r.s[r.s.length - 1] + Math.hypot(out[k] - out[k - 2], out[k + 1] - out[k - 1]));
  };
  const away = (r, e) => {                                     // unit direction from the end into the line
    const p = r.pts, n = p.length;
    const [x0, y0, x1, y1] = e ? [p[n - 2], p[n - 1], p[n - 4], p[n - 3]] : [p[0], p[1], p[2], p[3]];
    const m = Math.hypot(x1 - x0, y1 - y0) || 1; return [(x1 - x0) / m, (y1 - y0) / m];
  };
  let eased = 0;
  for (const list of at.values()) {
    if (list.length !== 2) continue;
    const [[la, ea], [lb, eb]] = list, A = roadLines[la], B = roadLines[lb];
    if (la === lb || Math.abs(A.hw - B.hw) < 0.2) continue;
    const [ax, ay] = away(A, ea), [bx, by] = away(B, eb);
    if (ax * bx + ay * by > -0.8) continue;
    const mid = (A.hw + B.hw) / 2;
    for (const [r, e] of [[A, ea], [B, eb]]) {
      dense(r);
      const len = r.s[r.s.length - 1], L = Math.min(20, len * 0.45), s0 = e ? len : 0;
      for (let q = 0; q < r.hws.length; q++) {
        const u = Math.abs(r.s[q] - s0) / L; if (u >= 1) continue;
        const f = u * u * (3 - 2 * u); r.hws[q] = mid + (r.hws[q] - mid) * f;
      }
    }
    eased++;
  }
  console.log(`${eased} joins between carriageways of different widths eased`);
}
const R = 3, U = tubes(roadLines);
const grown = new Uint8Array(N); for (let p = 0; p < N; p++) grown[p] = U[p] < R ? 1 : 0;
const dG = sdf(grown), dK = new Float32Array(N);
for (let p = 0; p < N; p++) dK[p] = Math.max(Math.min(U[p], dG[p] + R + 0.35), -dWet[p]);
blur(dK, 1);
const closed = new Uint8Array(N); for (let p = 0; p < N; p++) closed[p] = dK[p] < 0 ? 1 : 0;

// ---- Council's kerbside markings, laid on this kerb ----
const KM = new URL("parking-lines.geojson", RAW);
if (fs.existsSync(KM)) {
  const dAt = (x, y) => {
    const fx = Math.max(0, Math.min(W - 1.001, x / P - 0.5)), fy = Math.max(0, Math.min(H - 1.001, y / P - 0.5));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, p = j * W + i;
    return (dK[p] * (1 - u) + dK[p + 1] * u) * (1 - v) + (dK[p + W] * (1 - u) + dK[p + W + 1] * u) * v;
  };
  const snap = (x, y, to) => {
    if (Math.abs(dAt(x, y) - to) > 4) return null;
    for (let it = 0; it < 4; it++) {
      const gx = dAt(x + 0.5, y) - dAt(x - 0.5, y), gy = dAt(x, y + 0.5) - dAt(x, y - 0.5), g = Math.hypot(gx, gy);
      if (g < 0.2) return null;
      const d = dAt(x, y) - to; x -= gx / g * d; y -= gy / g * d;
    }
    return Math.abs(dAt(x, y) - to) < 0.15 && x >= 0 && y >= 0 && x <= AREA.W && y <= AREA.H ? [x, y] : null;
  };
  const dp = (pts, tol) => {                                   // Douglas–Peucker on [[x, y], ...]
    if (pts.length < 3) return pts;
    const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1], L = Math.hypot(bx - ax, by - ay) || 1e-9;
    let worst = 0, at = 0;
    for (let k = 1; k < pts.length - 1; k++) { const e = Math.abs((bx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (by - ay)) / L; if (e > worst) { worst = e; at = k; } }
    return worst <= tol ? [pts[0], pts[pts.length - 1]] : [...dp(pts.slice(0, at + 1), tol).slice(0, -1), ...dp(pts.slice(at), tol)];
  };
  const marks = { y: [], bays: [] }; let gone = 0, all = 0;
  for (const f of JSON.parse(fs.readFileSync(KM)).features) {
    const pr = f.properties, kind = pr.MARKINGCOLOUR === "Yellow" ? "y" : /Parallel Parking Bays - Corner/.test(pr.PAVEMENTMARKINGSUBTYPE) ? "bays" : null;
    if (!kind || pr.ASSETLIFECYCLE !== "In Service" || !f.geometry) continue;
    const to = kind === "y" ? -0.3 : 0;
    for (const L of f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const pts = L.map(([e, n]) => [e - AREA.E0, AREA.N0 + AREA.H - n]), dense = [];
      for (let k = 1; k < pts.length; k++) {
        const [ax, ay] = pts[k - 1], [bx, by] = pts[k], m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 2));
        for (let t = k === 1 ? 0 : 1; t <= m; t++) dense.push([ax + (bx - ax) * t / m, ay + (by - ay) * t / m]);
      }
      let run = [];
      const flush = () => {
        if (run.length >= 2) {
          const mid = Math.floor(run.length / 2), a = run[Math.max(0, mid - 1)], b = run[Math.min(run.length - 1, mid + 1)];
          const dx = b[0] - a[0], dy = b[1] - a[1], g = Math.hypot(dx, dy) || 1, [mx, my] = run[mid];
          if (dAt(mx - dy / g * 0.5, my + dx / g * 0.5) > dAt(mx, my)) run.reverse();   // road to the right: (−dy, dx)
          marks[kind].push(dp(run, 0.08).flat().map(v => Math.round(v * 10) / 10));
        }
        run = [];
      };
      for (const [x, y] of dense) { all++; const q = snap(x, y, to); if (q) run.push(q); else { gone++; flush(); } }
      flush();
    }
  }
  const len = list => list.reduce((s, p) => { for (let k = 2; k < p.length; k += 2) s += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]); return s; }, 0);
  fs.writeFileSync(new URL("kerbmarks.json", OUT), JSON.stringify({ source: "Brisbane City Council, Parking — Line locations, CC BY 4.0", ...marks }));
  console.log(`kerbmarks.json: ${(len(marks.y) / 1000).toFixed(1)} km yellow, ${(len(marks.bays) / 1000).toFixed(1)} km of parallel parking; ${(100 * gone / all).toFixed(0)}% of points too far from this kerb; ${(fs.statSync(new URL("kerbmarks.json", OUT)).size / 1024).toFixed(0)} KB`);
}

// Footpath edge: within 3 m of the kerb, or between kerb and a building less than 11 m away (CBD footpaths run
// to the building line), or on a mapped path or mall; never on the carriageway, river or railway.
const blocked = new Uint8Array(N);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.open) fillRings(b.rings, W, H, P, (i, j) => { blocked[j * W + i] = 1; });
const dB = distTo(blocked), Pt = tubes(pathLines, 4), Pm = sdf(mall), dF = new Float32Array(N);
for (let p = 0; p < N; p++)
  dF[p] = Math.max(Math.min(dK[p] - 3, (dK[p] + dB[p] - 11) / 2, Pt[p], Pm[p]), -dK[p], -dWet[p]);
blur(dF, 1);
const foot = new Uint8Array(N); for (let p = 0; p < N; p++) foot[p] = dF[p] < 0 ? 1 : 0;

// Asphalt tone: per street, spread a little past the kerb and blurred over 8 m so junctions blend.
const tone = new Float32Array(N);
for (let p = 0; p < N; p++) tone[p] = toneN[p] ? toneSum[p] / toneN[p] : 0.5;
blur(tone, 8);

// ---- Output at 1 m (2 × 2 means) ----
const SW = W / 2, SH = H / 2, out = Buffer.alloc(SW * SH * 3);
const q = (v, lo, hi) => Math.max(0, Math.min(255, Math.round((v - lo) / (hi - lo) * 255)));
for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
  const ps = [2 * j * W + 2 * i, 2 * j * W + 2 * i + 1, (2 * j + 1) * W + 2 * i, (2 * j + 1) * W + 2 * i + 1];
  const m = a => (a[ps[0]] + a[ps[1]] + a[ps[2]] + a[ps[3]]) / 4, o = (j * SW + i) * 3;
  out[o] = q(m(dK), -4, 12); out[o + 1] = q(m(dF), -4, 4);
  out[o + 2] = Math.round((64 + 191 * Math.max(0, Math.min(1, m(tone)))) * (1 - m(rail)));
}
await sharp(out, { raw: { width: SW, height: SH, channels: 3 } }).webp({ lossless: true, effort: 6 }).toFile(new URL("streets.webp", OUT).pathname.slice(1));

// Preview: asphalt, kerb, footpath, rail.
const pv = Buffer.alloc(SW * SH * 3);
for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
  const p = 2 * j * W + 2 * i, o = (j * SW + i) * 3;
  const c = river[p] ? [70, 90, 110] : rail[p] ? [150, 90, 60] : closed[p] ? [70 + 40 * tone[p], 72 + 40 * tone[p], 78 + 40 * tone[p]] : dK[p] < 0.5 ? [240, 240, 235] : dF[p] < 0 ? [200, 195, 180] : blocked[p] ? [120, 120, 130] : [235, 238, 225];
  pv.set(c, o);
}
await sharp(pv, { raw: { width: SW, height: SH, channels: 3 } }).png().toFile(new URL("streets-preview.png", RAW).pathname.slice(1));

const ha = m => (m.reduce((s, v) => s + (v ? 1 : 0), 0) * P * P / 1e4).toFixed(1);
console.log(`${roadLines.length} carriageways, ${pathLines.length} paths; carriageway ${ha(closed)} ha, footpath ${ha(foot)} ha, rail ${ha(rail)} ha`);
console.log(`streets.webp: ${(fs.statSync(new URL("streets.webp", OUT)).size / 1024).toFixed(0)} KB`);
