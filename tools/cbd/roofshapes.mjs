// npm run cbd:roofshapes (after cbd:roofs): pitched, hipped and other sloping roofs, from the 2019 LiDAR.
//
// buildings.json gives each building one height (plus tiers for a tower on a podium), so every roof is drawn flat.
// Many here aren't: hipped and gabled roofs on houses, pubs and heritage buildings, sheds, and big shaped roofs
// (the Convention Centre's saddles, QPAC, stations). For each footprint with roof points over 60% of it:
//   1. the roof surface (the highest building point per 1 m square, median-filtered) is sampled on a grid (0.5 m;
//      1 m over 1,500 m²) turned to the footprint's main wall direction; squares within a metre of a wall are left
//      out (they mix roof, gutter and ground), so the roof runs out to the walls evenly;
//   2. a simple roof is fitted first: a shed (one plane), a gable (two, a ridge along either axis), a hip (a gable
//      with sloping ends) or a pyramid, by least squares with a grid search for the ridge. Kept when its mean error over
//      the best 85% of points is under 0.3 m: drawn exactly, as clean planes (FIT sets the limit);
//   3. otherwise, on footprints of 1,500 m² or more that aren't heritage, the roof is split into planes by region growing (a cell
//      joins when within 0.3 m of the plane and sloping the same way within 10°; planes under 20 m² dissolve), curved
//      leftovers kept as a smoothed surface; each grid corner takes the mean of its cells' surfaces, so planes meet in
//      ridges and valleys and a step becomes a near-vertical face one cell wide. Kept only when at least half the roof
//      slopes or curves and no level plane covers over 55% of it (a flat roof with plant keeps the flat extrusion and
//      roofplant.mjs's measured plant). Smaller footprints (200 m² and up) and heritage roofs under 40 m tall are tried
//      the same way but kept only as clean planes (at most 8% curved, no plane under 6 m², few planes): a pub's cross
//      gables or a heritage roof's wings, not the lumps their balustrades and light wells made of a free mesh. On a
//      tower (40 m and up) planes grow looser (0.5 m, 15°, 40 m² at least): a crown that still won't split cleanly
//      stays flat, with its plant from roofplant.mjs;
//   4. the height field is meshed with Delatin (a greedy TIN, ISC licence), each triangle clipped to the footprint
//      (walls stand where OSM draws them), and a skirt stands along the walls from the eave (the walls' new top: the
//      roof edge's 5th percentile, at most the building's height) up to the roof edge: gable ends, a hall's high side.
// Output: public/data/cbd/roofshapes.bin (gzip), read by src/world/city.js, which stops the walls at the eave. Drawing
// only: the flood model never sees it, and buildings.json is untouched (outline indices are the keys). Buildings whose
// height isn't from the LiDAR (src other than "lidar": built since 2019, guesses, Queen's Wharf) are left alone.
//
// Format (little endian, gzipped): "FLRS", u32 version (2), u32 records; a record is u16 building index, u8 kind.
//   kind 1, a roof: f32 eave (m above the building's base), f32 x0, y0 (local metres, the corner the vertices count
//     from), u32 vertices, u32 triangles, u32 roof triangles, u32 wall triangles (in that order), then per vertex u16
//     x, y (cm from the corner) and u16 z (cm above the base), then u16 or u32 indices (u32 over 65,535 vertices).
//   kind 2, a new floor for a part or tier standing on a shaped roof: f32 mh (m above its base).
// --stats prints each roof (form, triangles); --dry writes nothing; --only=k,k builds those alone (WRITE=1 writes them).
import fs from "fs";
import zlib from "zlib";
import { ShapeUtils, Vector2 } from "three";
import Delatin from "delatin";
import { W1, H1, RAW, OUT, median3x3 } from "./lidar.mjs";
import { fillRings, pointInRings } from "./raster.mjs";

const STATS = process.argv.includes("--stats"), DRY = process.argv.includes("--dry");
const ONLY = (process.argv.find(a => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean).map(Number);
const rawRoof = fs.readFileSync(new URL("roofs-1m.bin", RAW));
const sm = median3x3(new Float32Array(rawRoof.buffer.slice(rawRoof.byteOffset, rawRoof.byteOffset + W1 * H1 * 4)));
const list = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));

// Roofs that came out like crumpled paper, by eye (the site walker's survey, 31 Dec 2026): a pit where the light went through glass or a lift
// overrun leaned into the roof round it. [a corner of the outline (local metres), its height, r]: dents and bumps narrower than 2r metres are
// filled and shaved before the planes are sought; r 0 keeps the roof flat.
const CRUMPLED = [
  [952.2, 1109.8, 127.6, 6],   // the tower at (−49, 37) in the world
  [225.8, 2031.3, 11.6, 5],   // Block D
  [1333, 1672, 35.6, 5],   // P Block
  [971.9, 2019.1, 9.2, 4],   // Otto Ristorante
  [1241.1, 1538.8, 21, 5],   // E Block
  [795, 451, 91.7, 0],   // the tower at (−205, −572)
];
const crumpled = new Map(CRUMPLED.map(([x, y, h, r]) => [list.findIndex(b => b.rings[0][0] === x && b.rings[0][1] === y && b.h === h), r]));
if (crumpled.has(-1)) console.warn("a roof named in CRUMPLED is no longer in buildings.json");

const CELL = 0.5, MIN_PLANE = +(process.env.MINP || 20), NEAR = +(process.env.NEAR || 0.3), BEND = 10 * Math.PI / 180;

// ---- Which squares belong to which footprint ----
const cen = r => { let x = 0, y = 0; for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; } return [x / (r.length / 2), y / (r.length / 2)]; };
const squaresOf = rings => { const s = []; fillRings(rings, W1, H1, 1, (x, y) => s.push(y * W1 + x)); return s; };
// What stands on what: tiers (of) on their outline, and OSM parts on an outline drawn with them (withParts).
const children = new Map();
list.forEach((p, i) => {
  if (p.hidden) return;
  if (p.of != null) { (children.get(p.of) || children.set(p.of, []).get(p.of)).push(i); return; }
  if (!p.part) return;
  const c = cen(p.rings[0]);
  list.forEach((b, k) => { if (k !== i && !b.part && b.withParts && pointInRings(c[0], c[1], b.rings)) (children.get(k) || children.set(k, []).get(k)).push(i); });
});
const q = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))];

// A footprint's own squares (less what stands on it) and their roof heights (m above the base), dropping heights in
// the lower third (ground or a neighbour's lower roof caught at the edge) or far over the top.
function squares(k) {
  const b = list[k], mh = b.mh || 0, span = b.h - mh, mask = new Set();
  for (const c of children.get(k) || []) for (const s of squaresOf(list[c].rings)) mask.add(s);
  const all = squaresOf(b.rings), own = all.filter(s => !mask.has(s));
  const lo = mh + 0.35 * span, hi = b.h + Math.max(12, 0.6 * span), z = new Map();
  for (const s of own) { const v = sm[s] - b.base; if (v === v && v >= lo && v <= hi) z.set(s, v); }
  return { own: new Set(own), z, cover: own.length ? z.size / own.length : 0 };
}

function mainAngle(ring) {          // the walls' commonest direction (mod 90°), length-weighted, in radians
  const h = new Float64Array(90);
  for (let i = 0, n = ring.length / 2; i < n; i++) {
    const j = (i + 1) % n, dx = ring[2 * j] - ring[2 * i], dy = ring[2 * j + 1] - ring[2 * i + 1], L = Math.hypot(dx, dy);
    let a = Math.atan2(dy, dx) * 180 / Math.PI; a = ((a % 90) + 90) % 90;
    for (let d = -2; d <= 2; d++) h[(Math.round(a) + d + 90) % 90] += L * (3 - Math.abs(d));
  }
  let best = 0; for (let a = 1; a < 90; a++) if (h[a] > h[best]) best = a;
  return best * Math.PI / 180;
}

// ---- Geometry helpers (in the turned frame (u, v)) ----
// Clip polygon `poly` ([[u, v], ...]) to the convex, counter-clockwise triangle `t` (Sutherland–Hodgman).
function clipToTri(poly, t) {
  let out = poly;
  for (let e = 0; e < 3 && out.length; e++) {
    const a = t[e], b = t[(e + 1) % 3], inp = out; out = [];
    const side = p => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    for (let i = 0; i < inp.length; i++) {
      const p = inp[i], r = inp[(i + 1) % inp.length], sp = side(p), sr = side(r);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sr >= 0)) { const f = sp / (sp - sr); out.push([p[0] + f * (r[0] - p[0]), p[1] + f * (r[1] - p[1])]); }
    }
  }
  return out;
}
const area2 = p => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] - p[i][0]) * (p[j][1] + p[i][1]); return a; };      // positive counter-clockwise (x right, y up)
const ccw = T => area2(T) < 0 ? [T[0], T[2], T[1]] : T;
function segBox(ax, ay, bx, by, x0, y0, x1, y1) {     // does segment a–b touch the box?
  if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) return false;
  const s = (x, y) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const c = [s(x0, y0), s(x1, y0), s(x1, y1), s(x0, y1)];
  return !(c.every(v => v > 0) || c.every(v => v < 0));
}
// Triangulate polygons [{ r: ring, holes: [ring] }] (rings [[u, v]]) with earcut.
function triangulate(polys) {
  const out = [];
  for (const { r, holes } of polys) {
    const all = [r, ...holes].flat();
    for (const f of ShapeUtils.triangulateShape(r.map(p => new Vector2(p[0], p[1])), holes.map(h => h.map(p => new Vector2(p[0], p[1])))))
      if (Math.abs(area2(f.map(i => all[i]))) > 1e-7) out.push(ccw(f.map(i => all[i])));
  }
  return out;
}
// Intersect polygons with the convex triangle T, and triangulate.
function clipPolys(polys, T) {
  const pieces = [];
  for (const o of polys) {
    const r = clipToTri(o.r, T); if (r.length < 3 || Math.abs(area2(r)) < 1e-7) continue;
    pieces.push({ r, holes: o.holes.map(h => clipToTri(h, T)).filter(h => h.length >= 3 && Math.abs(area2(h)) > 1e-7) });
  }
  return triangulate(pieces);
}

// ---- One footprint's roof ----
function roof(k) {
  const b = list[k], sq = squares(k);
  if (sq.own.size < 30 || sq.cover < 0.6 || crumpled.get(k) === 0) return null;
  const th = mainAngle(b.rings[0]), cs = Math.cos(th), sn = Math.sin(th);
  const toU = (x, y) => [x * cs + y * sn, -x * sn + y * cs], toX = (u, v) => [u * cs - v * sn, u * sn + v * cs];
  const n = b.n || 1, ringsUV = b.rings.map(r => { const p = []; for (let i = 0; i < r.length; i += 2) p.push(toU(r[i], r[i + 1])); return p; });
  const foot = ringsUV.slice(0, n).map(r => ({ r: area2(r) > 0 ? r : [...r].reverse(), holes: [] }));
  for (const h of ringsUV.slice(n)) { const home = foot.find(o => pointInRings(h[0][0], h[0][1], [o.r.flat()])) || foot[0]; home.holes.push(area2(h) < 0 ? h : [...h].reverse()); }
  const edges = []; for (const r of ringsUV) for (let i = 0; i < r.length; i++) edges.push([r[i], r[(i + 1) % r.length]]);
  const footFlat = ringsUV.map(r => r.flat());
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const r of ringsUV) for (const [u, v] of r) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const s = sq.own.size < +(process.env.BIG || 1500) ? CELL : 2 * CELL, M = 3;           // cells, and a margin of cells round the box
  u0 -= M * s; v0 -= M * s; u1 += M * s; v1 += M * s;
  const NU = Math.ceil((u1 - u0) / s), NV = Math.ceil((v1 - v0) / s), N = NU * NV;
  const cu = i => u0 + (i + 0.5) * s, cv = j => v0 + (j + 0.5) * s;
  // The surface at each cell centre: the square under it (own: inside the footprint and not under what stands on it;
  // valid: holding a height), and a filled, smoothed copy (5 × 5 squares' median) for curved patches.
  const sqAt = new Int32Array(N), own = new Uint8Array(N), valid = new Uint8Array(N), G = new Float32Array(N).fill(NaN);
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const [x, y] = toX(cu(i), cv(j)), S = Math.floor(y) * W1 + Math.floor(x), c = j * NU + i;
    sqAt[c] = S; own[c] = sq.own.has(S) ? 1 : 0;
    const z = sq.z.get(S); if (z !== undefined && own[c]) { valid[c] = 1; G[c] = z; }
  }
  // Squares on the wall line mix roof, gutter and the ground below: cells within EDGE m of a wall don't count, and
  // the planes inside run out to the walls instead (an even eave rather than a sawtooth).
  const EDGE = +(process.env.EDGE || 1.0);
  for (const [p, r] of edges) {
    const i0 = Math.max(0, Math.floor((Math.min(p[0], r[0]) - EDGE - u0) / s)), i1 = Math.min(NU - 1, Math.ceil((Math.max(p[0], r[0]) + EDGE - u0) / s));
    const j0 = Math.max(0, Math.floor((Math.min(p[1], r[1]) - EDGE - v0) / s)), j1 = Math.min(NV - 1, Math.ceil((Math.max(p[1], r[1]) + EDGE - v0) / s));
    const dx = r[0] - p[0], dy = r[1] - p[1], L2 = dx * dx + dy * dy || 1e-9;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * NU + i; if (!valid[c]) continue;
      const x = cu(i), y = cv(j), t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / L2));
      if (Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y) < EDGE) { valid[c] = 0; G[c] = NaN; }
    }
  }
  // Sub-square heights: bilinear between square centres where all four are valid, else the square's own.
  const zSq = S => sq.z.get(S);
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const c = j * NU + i; if (!valid[c]) continue;
    const [x, y] = toX(cu(i), cv(j)), fx = x - 0.5, fy = y - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    const a = zSq(iy * W1 + ix), bb = zSq(iy * W1 + ix + 1), cc = zSq((iy + 1) * W1 + ix), d = zSq((iy + 1) * W1 + ix + 1);
    if (a !== undefined && bb !== undefined && cc !== undefined && d !== undefined) {
      const zb = (a * (1 - ax) + bb * ax) * (1 - ay) + (cc * (1 - ax) + d * ax) * ay;
      if (Math.abs(zb - G[c]) < 0.4) G[c] = zb;             // not across a step
    }
  }
  if (crumpled.get(k)) {
    // Greyscale closing, then opening, over a disc of r metres (the cells that hold a height only).
    const R = Math.round(crumpled.get(k) / s), disc = []; for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di * di + dj * dj <= R * R) disc.push([di, dj]);
    const pass = pick => { const H = G.slice(); for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const c = j * NU + i; if (!valid[c]) continue; let m = H[c]; for (const [di, dj] of disc) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue; const e = jj * NU + ii; if (valid[e]) m = pick(m, H[e]); } G[c] = m; } };
    pass(Math.max); pass(Math.min); pass(Math.min); pass(Math.max);
  }
  // ---- A simple roof first: shed, gable or hip (a pyramid is a hip with no ridge), fitted to the points. Most
  // pitched roofs here are one of these, and drawn as such they are clean planes with straight ridges and hips. ----
  const NC = NU + 1, NR = NV + 1, Z = new Float64Array(NC * NR);
  let nPlanes = 0, nTin = 0, form = "free", tolZ = +(process.env.TOL || 0.35);
  const simple = sq.own.size <= +(process.env.SIMPLE_MAX || 4000) ? simpleRoof() : null;
  function simpleRoof() {
    const pu = [], pv = [], pz = [];
    for (let c = 0; c < N; c++) if (valid[c]) { pu.push(cu(c % NU)); pv.push(cv((c / NU) | 0)); pz.push(G[c]); }
    const n0 = pz.length; if (n0 < 40) return null;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const o of foot) for (const [u, v] of o.r) { a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
    const t = new Float64Array(n0);
    const fit = tf => {            // z = H − k·t by least squares; score = mean |residual| over the best 85%
      let st = 0, sz = 0, stt = 0, stz = 0;
      for (let i = 0; i < n0; i++) { t[i] = tf(pu[i], pv[i]); st += t[i]; sz += pz[i]; stt += t[i] * t[i]; stz += t[i] * pz[i]; }
      const vt = stt / n0 - (st / n0) ** 2; if (vt < 1e-6) return null;
      const k = -(stz / n0 - st / n0 * sz / n0) / vt, H = sz / n0 + k * st / n0;
      if (!(k > 0.12 && k < 3)) return null;
      const r = new Float64Array(n0); for (let i = 0; i < n0; i++) r[i] = Math.abs(pz[i] - (H - k * t[i]));
      r.sort(); let e = 0; const m = Math.floor(n0 * 0.85); for (let i = 0; i < m; i++) e += r[i];
      return { H, k, err: e / m, good: r[Math.floor(n0 * 0.75)] };
    };
    let best = null;
    const tryForm = (name, tf, params, meta) => { const f2 = fit(tf); if (f2 && (!best || f2.err + 0.02 * params < best.err + 0.02 * best.params)) best = { ...f2, name, tf, params, meta }; };
    const W = a1 - a0, D = b1 - b0, step = 0.25;
    // gables: ridge along u (at v = r) or along v (at u = r)
    for (let r = b0 + 0.25 * D; r <= b1 - 0.25 * D; r += step) tryForm("gable", (u, v) => Math.abs(v - r), 3, { along: true, r });
    for (let r = a0 + 0.25 * W; r <= a1 - 0.25 * W; r += step) tryForm("gable", (u, v) => Math.abs(u - r), 3, { along: false, r });
    const g = best;
    // hips: the gable's ridge shortened by L at each end, the ends sloping as the sides
    if (g) {
      const { along, r: rr } = g.meta, half = along ? W / 2 : D / 2;
      for (let mid = (along ? a0 : b0) + 0.4 * 2 * half; mid <= (along ? a0 : b0) + 0.6 * 2 * half; mid += 0.5) for (let L = 0; L < half; L += 0.5)
        tryForm(L === 0 ? "pyramid" : "hip", along ? (u, v) => Math.max(Math.abs(v - rr), Math.abs(u - mid) - L) : (u, v) => Math.max(Math.abs(u - rr), Math.abs(v - mid) - L), 4);
    }
    // a shed: one sloping plane
    { let sx = 0, sy = 0, sz = 0, sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
      for (let i = 0; i < n0; i++) { const x = pu[i] - a0, y = pv[i] - b0, z = pz[i]; sx += x; sy += y; sz += z; sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z; }
      const mx = sx / n0, my = sy / n0, mz = sz / n0, cxx = sxx / n0 - mx * mx, cxy = sxy / n0 - mx * my, cyy = syy / n0 - my * my, cxz = sxz / n0 - mx * mz, cyz = syz / n0 - my * mz, det = cxx * cyy - cxy * cxy;
      if (Math.abs(det) > 1e-9) {
        const pa = (cxz * cyy - cyz * cxy) / det, pb = (cyz * cxx - cxz * cxy) / det, slope = Math.hypot(pa, pb);
        if (slope > 0.08) {      // as H − k·t with t the distance down the slope
          const dx = -pa / slope, dy = -pb / slope; tryForm("shed", (u, v) => (u - a0) * dx + (v - b0) * dy, 3);
        }
      } }
    if (!best || best.err > +(process.env.FIT || 0.3) || best.good > 2 * +(process.env.FIT || 0.3)) return null;
    return { form: best.name, z: (u, v) => best.H - best.k * best.tf(u, v) };
  }
  // A roof that isn't one of those is meshed freely only on big footprints (halls, stations, the Convention Centre's
  // saddles): on small ones the free mesh is mostly the noise of the points, and the flat extrusion reads better.
  // Nor on heritage buildings: their roofs (balustrades, pavilions, lanterns, light wells) come out as lumps, and they
  // read better as the flat extrusion until they are drawn by hand.
  // Smaller roofs (200 m² and up, under 40 m tall) and heritage roofs that fit no simple form are tried as planes too (a pub's cross
  // gables, a terrace of hips, a heritage roof's wings), and kept only when clean planes hold nearly all of it
  // (relaxed, below): the curved patches are where they turned to lumps.
  const relaxed = !simple && (sq.own.size < +(process.env.FREE_MIN || 1500) || b.her);
  // A tower's crown (40 m and up) is a few big faces and a plant level: there the points' noise and the plant broke it
  // into many small planes and lumps, so planes there are grown looser (0.5 m, 15°), none under 40 m², and the curved
  // patches are smoothed further (eight passes).
  const tower = b.h >= 40, near = tower ? 0.5 : NEAR, bend = tower ? 15 * Math.PI / 180 : BEND, minPlane = tower ? 40 : MIN_PLANE;
  if (relaxed && (sq.own.size < +(process.env.RELAX_MIN || 200) || b.h >= 40)) return null;   // not towers' crowns
  if (simple) {
    form = simple.form; tolZ = 0.03; nPlanes = 1;
    for (let j = 0; j < NR; j++) for (let i = 0; i < NC; i++) Z[j * NC + i] = simple.z(u0 + i * s, v0 + j * s);
  } else {
  // Local planes: least squares over valid cells within R, in metres (z = a·du + b·dv + c), and the fit's rms.
  const R = Math.max(1, Math.round(1.25 / s)), A = new Float32Array(N), B = new Float32Array(N), res = new Float32Array(N).fill(Infinity);
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const c = j * NU + i; if (!valid[c]) continue;
    let n0 = 0, sx = 0, sy = 0, sz = 0, sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
      const e = jj * NU + ii; if (!valid[e]) continue;
      const x = di * s, y = dj * s, z = G[e]; n0++; sx += x; sy += y; sz += z; sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z;
    }
    if (n0 < 6) continue;
    const mx = sx / n0, my = sy / n0, mz = sz / n0, cxx = sxx / n0 - mx * mx, cxy = sxy / n0 - mx * my, cyy = syy / n0 - my * my, cxz = sxz / n0 - mx * mz, cyz = syz / n0 - my * mz;
    const det = cxx * cyy - cxy * cxy; if (Math.abs(det) < 1e-9) continue;
    const a = (cxz * cyy - cyz * cxy) / det, bb = (cyz * cxx - cxz * cxy) / det, c0 = mz - a * mx - bb * my;
    let e2 = 0;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
      const e = jj * NU + ii; if (valid[e]) e2 += (G[e] - (a * di * s + bb * dj * s + c0)) ** 2;
    }
    A[c] = a; B[c] = bb; res[c] = Math.sqrt(e2 / n0);
  }
  const angle = (a1, b1, a2, b2) => Math.acos(Math.min(1, (a1 * a2 + b1 * b2 + 1) / Math.sqrt((a1 * a1 + b1 * b1 + 1) * (a2 * a2 + b2 * b2 + 1))));
  // Planes by region growing, seeded from the flattest cells. A plane: z = pa·u + pb·v + pc (cell centres in metres).
  const lab = new Int32Array(N).fill(-1), planes = [];
  const fitPlane = cells => {
    let n0 = 0, sx = 0, sy = 0, sz = 0, sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
    for (const c of cells) { if (!valid[c]) continue; const x = cu(c % NU), y = cv((c / NU) | 0), z = G[c]; n0++; sx += x; sy += y; sz += z; sxx += x * x; sxy += x * y; syy += y * y; sxz += x * z; syz += y * z; }
    if (n0 < 3) return null;
    const mx = sx / n0, my = sy / n0, mz = sz / n0, cxx = sxx / n0 - mx * mx, cxy = sxy / n0 - mx * my, cyy = syy / n0 - my * my, cxz = sxz / n0 - mx * mz, cyz = syz / n0 - my * mz;
    const det = cxx * cyy - cxy * cxy; if (Math.abs(det) < 1e-9) return { pa: 0, pb: 0, pc: mz };
    const pa = (cxz * cyy - cyz * cxy) / det, pb = (cyz * cxx - cxz * cxy) / det;
    return { pa, pb, pc: mz - pa * mx - pb * my };
  };
  const zPlane = (p, u, v) => p.pa * u + p.pb * v + p.pc;
  const order = []; for (let c = 0; c < N; c++) if (valid[c] && res[c] < +(process.env.SEED || 0.12)) order.push(c);
  order.sort((x, y) => res[x] - res[y]);
  const tried = new Uint8Array(N);
  for (const seed of order) {
    if (lab[seed] !== -1 || tried[seed]) continue;
    const id = planes.length, cells = [seed]; lab[seed] = id;
    let p = { pa: A[seed], pb: B[seed], pc: G[seed] - A[seed] * cu(seed % NU) - B[seed] * cv((seed / NU) | 0) }, refit = 16;
    for (let qi = 0; qi < cells.length; qi++) {
      const c = cells[qi], i = c % NU, j = (c / NU) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
        const e = jj * NU + ii; if (lab[e] !== -1 || !valid[e]) continue;
        if (Math.abs(G[e] - zPlane(p, cu(ii), cv(jj))) > near) continue;
        if (res[e] < 0.15 && angle(A[e], B[e], p.pa, p.pb) > bend) continue;
        lab[e] = id; cells.push(e);
        if (cells.length >= refit) { p = fitPlane(cells) || p; refit = Math.ceil(cells.length * 1.5); }
      }
    }
    p = fitPlane(cells) || p;
    if (cells.length * s * s < minPlane) { for (const c of cells) { lab[c] = -1; tried[c] = 1; } planes.push(null); continue; }
    planes.push({ ...p, cells, kind: "plane" });
  }
  // Neighbouring planes that are one plane (same slope within 4°, within 0.12 m along their meeting) merge.
  const parent = planes.map((_, i) => i), find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  {
    const meet = new Map();
    for (let c = 0; c < N; c++) {
      const a = lab[c]; if (a < 0) continue;
      const i = c % NU, j = (c / NU) | 0;
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const ii = i + di, jj = j + dj; if (ii >= NU || jj >= NV) continue;
        const bb = lab[jj * NU + ii]; if (bb < 0 || bb === a) continue;
        const key = Math.min(a, bb) * 1e6 + Math.max(a, bb), u = (cu(i) + cu(ii)) / 2, v = (cv(j) + cv(jj)) / 2;
        const d = Math.abs(zPlane(planes[a], u, v) - zPlane(planes[bb], u, v));
        const m = meet.get(key) || [0, 0]; m[0] += d; m[1]++; meet.set(key, m);
      }
    }
    for (const [key, [d, cnt]] of meet) {
      const a = Math.floor(key / 1e6), bb = key % 1e6;
      if (d / cnt < 0.12 && angle(planes[a].pa, planes[a].pb, planes[bb].pa, planes[bb].pb) < 4 * Math.PI / 180) parent[find(bb)] = find(a);
    }
    for (let c = 0; c < N; c++) if (lab[c] >= 0) lab[c] = find(lab[c]);
    for (let i = 0; i < planes.length; i++) if (planes[i] && find(i) !== i) { planes[find(i)].cells.push(...planes[i].cells); planes[i] = null; }
    for (const p of planes) if (p) Object.assign(p, fitPlane(p.cells));
  }
  // What no plane took: curved patches of 20 m² or more with a metre of relief become surface meshes; the rest goes to
  // the neighbouring plane it fits best.
  {
    const seen = new Uint8Array(N);
    for (let c0 = 0; c0 < N; c0++) {
      if (lab[c0] !== -1 || !valid[c0] || seen[c0]) continue;
      const comp = [c0]; seen[c0] = 1;
      for (let qi = 0; qi < comp.length; qi++) {
        const c = comp[qi], i = c % NU, j = (c / NU) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
          const e = jj * NU + ii; if (lab[e] === -1 && valid[e] && !seen[e]) { seen[e] = 1; comp.push(e); }
        }
      }
      const zs = comp.map(c => G[c]).sort((x, y) => x - y);
      if (comp.length * s * s >= 20 && q(zs, 0.95) - q(zs, 0.05) >= 1) { const id = planes.length; for (const c of comp) lab[c] = id; planes.push({ kind: "tin", cells: comp }); }
    }
    for (let changed = true; changed;) {
      changed = false;
      for (let c = 0; c < N; c++) {
        if (lab[c] !== -1 || !valid[c]) continue;
        const i = c % NU, j = (c / NU) | 0; let best = -1, bd = Infinity;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
          const l = lab[jj * NU + ii]; if (l < 0) continue;
          const d = planes[l].kind === "tin" ? 0.3 : Math.abs(G[c] - zPlane(planes[l], cu(i), cv(j)));
          if (d < bd) { bd = d; best = l; }
        }
        if (best >= 0) { lab[c] = best; planes[best].cells.push(c); changed = true; }
      }
    }
  }
  const live = planes.filter(Boolean);
  nPlanes = live.filter(p => p.kind === "plane").length; nTin = live.length - nPlanes;
  if (!live.length) return null;
  // One level plane and nothing else: the flat extrusion already draws it.
  if (live.length === 1 && live[0].kind === "plane" && Math.hypot(live[0].pa, live[0].pb) < 0.05) return null;
  // A flat roof carrying plant, a lift overrun or a parapet: most of it one level plane. The flat extrusion (and the
  // roof kit in city.js) draws it; the shapes are kept for roofs that slope.
  { let nv = 0; for (let c = 0; c < N; c++) nv += valid[c];
    const level = live.filter(p => p.kind === "plane" && Math.hypot(p.pa, p.pb) < 0.05).reduce((m, p) => Math.max(m, p.cells.length), 0);
    if (level >= +(process.env.FLATSHARE || 0.55) * nv) return null;
    // and only roofs that mostly slope or curve: pitched, hipped, domed, saddled (not a flat roof in many pieces)
    const sloped = live.filter(p => p.kind === "tin" || Math.hypot(p.pa, p.pb) >= 0.1).reduce((m, p) => m + p.cells.filter(c => valid[c]).length, 0);
    if (sloped < +(process.env.SLOPED || 0.5) * nv) return null;
    if (relaxed) {                     // planes only: at most 8% of the roof curved, no plane under 6 m², and few planes
      const curved = live.filter(p => p.kind === "tin").reduce((m, p) => m + p.cells.filter(c => valid[c]).length, 0);
      const small = live.filter(p => p.kind === "plane" && p.cells.length * s * s < 6).length;
      if (curved > 0.08 * nv || small > 0 || nPlanes > Math.max(4, sq.own.size / 60)) return null;
    } }
  // Labels reach the rest of the footprint (no points, or under what stands on it) and 1.5 m past the walls, from the
  // nearest labelled cell, so traced planes overshoot the walls and are clipped to them exactly.
  {
    let front = []; const dist = new Int32Array(N).fill(-1);
    for (let c = 0; c < N; c++) if (lab[c] >= 0) { dist[c] = 0; front.push(c); }
    for (let step = 1; front.length; step++) {
      const next = [];
      for (const c of front) {
        const i = c % NU, j = (c / NU) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
          const e = jj * NU + ii; if (dist[e] >= 0) continue;
          const [x, y] = [cu(ii), cv(jj)], inside = pointInRings(x, y, footFlat);
          void inside;   // every cell of the box gets a label: no cliff for the mesh to chase outside the walls
          dist[e] = step; lab[e] = lab[c]; next.push(e);
        }
      }
      front = next;
    }
  }
  // ---- Surfaces ----
  
  const surf = (l, u, v) => {
    const p = planes[l];
    if (p.kind === "plane") return zPlane(p, u, v);
    // a curved patch: the smoothed surface, bilinear between cell centres
    const fi = Math.min(NU - 1.001, Math.max(0, (u - u0) / s - 0.5)), fj = Math.min(NV - 1.001, Math.max(0, (v - v0) / s - 0.5));
    const i = Math.floor(fi), j = Math.floor(fj), a = fi - i, bb = fj - j, Gs = p.Gs;
    return (Gs[j * NU + i] * (1 - a) + Gs[j * NU + i + 1] * a) * (1 - bb) + (Gs[(j + 1) * NU + i] * (1 - a) + Gs[(j + 1) * NU + i + 1] * a) * bb;
  };
  for (const p of live) if (p.kind === "tin") {
    // its cells' heights, filled outward and smoothed (5 × 5 cells' median) so the mesh follows the curve, not the speckle
    const Gs = new Float32Array(N).fill(NaN); for (const c of p.cells) Gs[c] = G[c];
    for (let pass = 0, todo = true; todo && pass < 400; pass++) {
      todo = false; const nx = Gs.slice();
      for (let c = 0; c < N; c++) { if (Gs[c] === Gs[c]) continue; const i = c % NU, j = (c / NU) | 0; let sum = 0, cnt = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue; const w = Gs[jj * NU + ii]; if (w === w) { sum += w; cnt++; } }
        if (cnt) nx[c] = sum / cnt; else todo = true; }
      Gs.set(nx);
    }
    const Q = Gs.slice(), w = [];
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { w.length = 0; for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < NU && jj < NV) w.push(Q[jj * NU + ii]); } w.sort((x, y) => x - y); Gs[j * NU + i] = w[w.length >> 1]; }
    // then three passes of a 5 × 5 mean (close to a Gaussian of 1.2 m): a dome or a saddle is smooth, and smooth
    // takes few triangles
    for (let pass = 0; pass < (tower ? 8 : +(process.env.BLUR ?? 3)); pass++) {
      const Q2 = Gs.slice();
      for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { let sum = 0, cnt = 0; for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < NU && jj < NV) { sum += Q2[jj * NU + ii]; cnt++; } } Gs[j * NU + i] = sum / cnt; }
    }
    p.Gs = Gs;
  }
  // ---- One height field: each grid corner the mean of its cells' surfaces there. Planes meet in ridges, hips and
  // valleys where they cross; a step (plant, a setback) becomes a face one cell wide, near vertical. ----
  for (let j = 0; j < NR; j++) for (let i = 0; i < NC; i++) {
    const u = u0 + i * s, v = v0 + j * s; let sum = 0, cnt = 0;
    for (const [di, dj] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
      const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NU || jj >= NV) continue;
      const l = lab[jj * NU + ii]; if (l < 0) continue;
      sum += surf(l, u, v); cnt++;
    }
    Z[j * NC + i] = cnt ? sum / cnt : NaN;
  }
  for (let k2 = 0; k2 < Z.length; k2++) if (Z[k2] !== Z[k2]) Z[k2] = 0;
  }
  const tin = new Delatin(Z, NC, NR); tin.run(tolZ);
  // ---- Triangles, clipped to the footprint ----
  const roofT = [], wallT = [];
  const node = id => [u0 + tin.coords[2 * id] * s, v0 + tin.coords[2 * id + 1] * s, Z[tin.coords[2 * id + 1] * NC + tin.coords[2 * id]]];
  for (let t = 0; t < tin.triangles.length; t += 3) {
    const T = ccw([node(tin.triangles[t]), node(tin.triangles[t + 1]), node(tin.triangles[t + 2])]);
    const bu0 = Math.min(T[0][0], T[1][0], T[2][0]), bu1 = Math.max(T[0][0], T[1][0], T[2][0]), bv0 = Math.min(T[0][1], T[1][1], T[2][1]), bv1 = Math.max(T[0][1], T[1][1], T[2][1]);
    const cut = edges.some(([p, r]) => segBox(p[0], p[1], r[0], r[1], bu0, bv0, bu1, bv1));
    if (!cut) { if (pointInRings((T[0][0] + T[1][0] + T[2][0]) / 3, (T[0][1] + T[1][1] + T[2][1]) / 3, footFlat)) roofT.push(T); continue; }
    const [p0, p1, p2] = T, d1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], d2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nz = d1[0] * d2[1] - d1[1] * d2[0]; if (Math.abs(nz) < 1e-12) continue;
    const nx = d1[1] * d2[2] - d1[2] * d2[1], ny = d1[2] * d2[0] - d1[0] * d2[2];
    for (const F of clipPolys(foot, T.map(q2 => [q2[0], q2[1]]))) roofT.push(F.map(([u, v]) => [u, v, p0[2] - (nx * (u - p0[0]) + ny * (v - p0[1])) / nz]));
  }
  if (!roofT.length) return null;
  const inFoot = (u, v) => pointInRings(u, v, footFlat);
  // The skirt: along the footprint's walls, from the eave up to each roof triangle's edge lying on a wall.
  const onEdge = (p, e) => { const [a, r] = edges[e], dx = r[0] - a[0], dy = r[1] - a[1], L2 = dx * dx + dy * dy; if (L2 < 1e-8) return false; const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2; if (t < -1e-6 || t > 1 + 1e-6) return false; const ex = a[0] + t * dx - p[0], ey = a[1] + t * dy - p[1]; return ex * ex + ey * ey < 1e-6; };
  const rim = [];
  for (const T of roofT) for (let i = 0; i < 3; i++) {
    const P0 = T[i], P1 = T[(i + 1) % 3];
    for (let e = 0; e < edges.length; e++) if (onEdge(P0, e) && onEdge(P1, e)) {
      const [a, r] = edges[e], ex = r[0] - a[0], ey = r[1] - a[1], L = Math.hypot(ex, ey) || 1;
      let nx = ey / L, ny = -ex / L; const mx = (P0[0] + P1[0]) / 2, my = (P0[1] + P1[1]) / 2;
      if (inFoot(mx + nx * 0.05, my + ny * 0.05)) { nx = -nx; ny = -ny; }
      rim.push({ P0, P1, n: [nx, ny], L: Math.hypot(P1[0] - P0[0], P1[1] - P0[1]) }); break;
    }
  }
  const zs = rim.map(r => [Math.min(r.P0[2], r.P1[2]), r.L]).sort((x, y) => x[0] - y[0]);
  let tot = 0; for (const [, w] of zs) tot += w;
  let acc = 0, eave = zs.length ? zs[0][0] : b.h; for (const [z, w] of zs) { acc += w; if (acc >= 0.05 * tot) { eave = z; break; } }
  eave = Math.max((b.mh || 0) + 2, Math.min(eave, b.h));
  for (const { P0, P1, n: nn } of rim) {
    if (P0[2] <= eave + 0.02 && P1[2] <= eave + 0.02) continue;
    wallT.push({ q: [[P0[0], P0[1], eave], [P1[0], P1[1], eave], [P1[0], P1[1], Math.max(P1[2], eave)], [P0[0], P0[1], Math.max(P0[2], eave)]], n: nn });
  }
  // ---- To local metres (x east, y south), shared vertices to the centimetre ----
  let x0 = Infinity, y0 = Infinity;
  const toXY = ([u, v, z]) => { const [x, y] = toX(u, v); x0 = Math.min(x0, x); y0 = Math.min(y0, y); return [x, y, z]; };
  const R3 = roofT.map(T => T.map(toXY));
  const quadTris = list2 => list2.flatMap(({ q: Q, n: nn }) => {
    const [x, y] = toX(...nn).map((v, i) => v - toX(0, 0)[i]), P = Q.map(toXY);
    return [[P[0], P[1], P[2]], [P[0], P[2], P[3]]].map(T => ({ T, n: [x, y] }));
  });
  const W3 = quadTris(wallT);
  x0 = Math.floor(x0); y0 = Math.floor(y0);
  const verts = [], idx = [], seen = new Map();
  const vid = ([x, y, z]) => { const X = Math.round((x - x0) * 100), Y = Math.round((y - y0) * 100), Z = Math.max(0, Math.round(z * 100)); const key = X * 4e9 + Y * 7e4 + Z; let i = seen.get(key); if (i === undefined) { i = verts.length / 3; seen.set(key, i); verts.push(X, Y, Z); } return i; };
  // world X = x, Y = z, Z = y: a triangle's normal from (B − A) × (C − A)
  const normal = (A2, B2, C2) => { const ux = B2[0] - A2[0], uy = B2[2] - A2[2], uz = B2[1] - A2[1], vx = C2[0] - A2[0], vy = C2[2] - A2[2], vz = C2[1] - A2[1]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; };
  const emit = (A2, B2, C2) => { const ia = vid(A2), ib = vid(B2), ic = vid(C2); if (ia === ib || ib === ic || ia === ic) return 0; idx.push(ia, ib, ic); return 1; };
  let nR = 0, nW = 0;
  for (const [A2, B2, C2] of R3) nR += normal(A2, B2, C2)[1] >= 0 ? emit(A2, B2, C2) : emit(A2, C2, B2);
  const side = ({ T: [A2, B2, C2], n: nn }) => { const m = normal(A2, B2, C2); return m[0] * nn[0] + m[2] * nn[1] >= 0 ? emit(A2, B2, C2) : emit(A2, C2, B2); };
  for (const t of W3) nW += side(t);
  return { eave, x0, y0, verts, idx, counts: [nR, nW], form, planes: nPlanes, tin: nTin };
}

// ---- All footprints ----
const recs = [], floors = [];
let tris = 0, verts = 0;
const t0 = performance.now();
list.forEach((b, k) => {
  if (ONLY.length && !ONLY.includes(k)) return;
  if (b.hidden || b.open || b.h < 2.5 || b.src === "known" || b.src === "estimate" || b.src !== "lidar") return;
  let m = null;
  try { m = roof(k); } catch (e) { console.log(`  ${k} ${b.name || ""}: ${e.message}`); }
  if (!m || !m.idx.length) return;
  recs.push({ k, ...m }); tris += m.idx.length / 3; verts += m.verts.length / 3;
  if (STATS) console.log(`${String(k).padStart(4)} ${(b.name || "").slice(0, 36).padEnd(36)} h ${b.h.toFixed(1).padStart(6)} eave ${m.eave.toFixed(1).padStart(6)} ${m.form.padEnd(7)} planes ${String(m.planes).padStart(3)} curved ${m.tin} tris ${m.counts.join("/")}`);
  // whatever stands on it starts no higher than its eave
  for (const ch of children.get(k) || []) { const p = list[ch], floor = Math.round((b.base + m.eave - p.base) * 100) / 100; if (floor < (p.mh || 0)) floors.push({ k: ch, mh: Math.max(0, floor) }); }
});
console.log(`${recs.length} roofs, ${tris} triangles, ${verts} vertices, ${floors.length} parts lowered onto them (${((performance.now() - t0) / 1000).toFixed(1)} s)`);

let size = 12;
for (const r of recs) size += 3 + 28 + 6 * r.verts.length / 3 + r.idx.length * (r.verts.length / 3 > 65535 ? 4 : 2);
size += floors.length * 7;
const buf = Buffer.alloc(size); let o = 0;
buf.write("FLRS", 0); o = 4; buf.writeUInt32LE(2, o); o += 4; buf.writeUInt32LE(recs.length + floors.length, o); o += 4;
for (const r of recs) {
  buf.writeUInt16LE(r.k, o); o += 2; buf.writeUInt8(1, o); o += 1;
  buf.writeFloatLE(r.eave, o); o += 4; buf.writeFloatLE(r.x0, o); o += 4; buf.writeFloatLE(r.y0, o); o += 4;
  const nv = r.verts.length / 3, nt = r.idx.length / 3, big = nv > 65535;
  buf.writeUInt32LE(nv, o); o += 4; buf.writeUInt32LE(nt, o); o += 4;
  for (const c of r.counts) { buf.writeUInt32LE(c, o); o += 4; }
  for (const v of r.verts) { buf.writeUInt16LE(Math.min(65535, v), o); o += 2; }
  for (const i of r.idx) { if (big) { buf.writeUInt32LE(i, o); o += 4; } else { buf.writeUInt16LE(i, o); o += 2; } }
}
for (const f of floors) { buf.writeUInt16LE(f.k, o); o += 2; buf.writeUInt8(2, o); o += 1; buf.writeFloatLE(f.mh, o); o += 4; }
const gz = zlib.gzipSync(buf.subarray(0, o), { level: 9 });
console.log(`roofshapes.bin: ${(o / 1024).toFixed(0)} KB, ${(gz.length / 1024).toFixed(0)} KB gzipped`);
if (!DRY && (!ONLY.length || process.env.WRITE)) fs.writeFileSync(new URL("roofshapes.bin", OUT), gz);
