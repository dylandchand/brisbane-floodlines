// npm run cbd:roofplant (after cbd:roofs and cbd:roofshapes): what stands on the CBD's flat roofs, from the 2019 LiDAR.
//
// buildings.json gives a flat roof one height, the 90th percentile of the roof surface, so plant rooms, lift
// overruns, cooling towers and screens either vanish or lift the whole roof to their top; city.js then scattered
// made-up plant on it (roofKit). Here, for each footprint whose height is from the LiDAR, has roof points over most
// of it, and has nothing standing on it (no tier or part):
//   1. the roof surface (the highest building point per 1 m square, median-filtered 3 × 3) inside the footprint,
//      leaving out squares within 1.2 m of a wall (parapets, gutters, the ground beside);
//   2. the roof's own level: the most common height (0.25 m bins, smoothed), refined to the median within 0.4 m of
//      it. Kept only when at least 35% of the roof lies within 0.4 m of it (a flat roof); otherwise the roof is left
//      as it is;
//   3. what stands 1 m or more over that level (to 20 m) in 8-connected patches of 4 m² or more, each as boxes
//      squared to the footprint's longest wall: a patch filling under 55% of its box is cut in two along its longer
//      side, up to three times (an L of plant becomes two boxes, a ring of screens four); each box as tall as the
//      80th percentile of its squares, shrunk until its corners lie inside the footprint.
// Output: public/data/cbd/roofplant.json, by building index: [roof level (m above the base), [[x, y, half length,
// half width, angle, height], …]] in local metres (x east, y south; angle of the length from east toward south).
// A third element, when there is any, lists the boxes 2.5 m and taller traced at 0.5 m from the 0.5 m surface (as
// roofrelief.mjs reads it): [box index, outline [x, y, …], height, upper outline or null, its height]; city.js draws
// those outlines in place of their boxes (the boxes stay for roofrelief.mjs and roofphoto.mjs).
// An entry with no boxes says the roof was measured flat and bare. city.js draws the roof at that level and the
// boxes on it in place of roofKit's. Drawing only: the model never sees it.
// --stats prints each roof; --dry writes nothing.
import fs from "fs";
import { W1, H1, RAW, OUT, median3x3, surface, CLASS } from "./lidar.mjs";
import { fillRings, pointInRings, ringArea, traceSquares } from "./raster.mjs";

const STATS = process.argv.includes("--stats"), DRY = process.argv.includes("--dry");
const raw = fs.readFileSync(new URL("roofs-1m.bin", RAW));
const sm = median3x3(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + W1 * H1 * 4)));
const list = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
// The 0.5 m surface (as roofrelief.mjs), for the outlines of what is drawn as geometry.
const G2 = W1 * 2, Z05 = await surface([CLASS.BUILDING], "roofs-05.bin", "building", false, 2);
const GEO_MIN = 2.5;                       // as city.js and roofrelief.mjs: lower plant is in the relief
const med05 = (i, j) => {                  // 3 × 3 median of the 0.5 m surface (NaN where it has no points)
  const w = [];
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const z = Z05[(j + dj) * G2 + i + di]; if (z === z) w.push(z); }
  if (w.length < 5) return NaN;
  w.sort((a, b) => a - b); return w[w.length >> 1];
};

// What stands on what (as roofshapes.mjs): tiers on their outline, and OSM parts on an outline drawn with them.
const cen = r => { let x = 0, y = 0; for (let k = 0; k < r.length; k += 2) { x += r[k]; y += r[k + 1]; } return [x / (r.length / 2), y / (r.length / 2)]; };
const under = new Set();
list.forEach((p, i) => {
  if (p.hidden) return;
  if (p.of != null) { under.add(p.of); return; }
  if (!p.part) return;
  const c = cen(p.rings[0]);
  list.forEach((b, k) => { if (k !== i && !b.part && b.withParts && pointInRings(c[0], c[1], b.rings)) under.add(k); });
});
// Tiers stand on each other too: a lower tier of the same outline is under a higher one whose middle it holds.
list.forEach((p, i) => {
  if (p.of == null) return;
  const c = cen(p.rings[0]);
  list.forEach((t, k) => { if (k !== i && t.of === p.of && t.h < p.h && pointInRings(c[0], c[1], t.rings.slice(0, t.n || 1))) under.add(k); });
});

const q = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))];
const edgeDist = (x, y, rings) => {
  let d = Infinity;
  for (const r of rings) for (let k = 0, n = r.length / 2; k < n; k++) {
    const ax = r[2 * k], ay = r[2 * k + 1], bx = r[2 * ((k + 1) % n)], by = r[2 * ((k + 1) % n) + 1], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return d;
};
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;

const out = {}, stats = { roofs: 0, bare: 0, boxes: 0, notFlat: 0, few: 0, shapes: 0, two: 0 };
list.forEach((b, k) => {
  if (b.hidden || b.open || b.src !== "lidar" || b.h < 8 || under.has(k)) return;
  const rings = b.rings.slice(0, b.n || 1), area = Math.abs(ringArea(rings[0]));
  if (area < 100) return;
  const sq = [];
  fillRings(rings, W1, H1, 1, (x, y) => {
    const v = sm[y * W1 + x] - b.base;
    if (v === v && edgeDist(x + 0.5, y + 0.5, b.rings) >= 1.2) sq.push([x, y, v]);
  });
  if (sq.length < area * 0.4 || sq.length < 40) { stats.few++; return; }
  // The roof's level: the most common height.
  const NB = Math.ceil((b.h + 25) / 0.25), hist = new Float32Array(NB);
  for (const [, , v] of sq) { const i = Math.floor(v / 0.25); if (i >= 0 && i < NB) hist[i]++; }
  let best = -1, bi = 0;
  for (let i = 0; i < NB; i++) { const s = (hist[i - 1] || 0) + 2 * hist[i] + (hist[i + 1] || 0); if (s > best) { best = s; bi = i; } }
  const near = sq.map(s => s[2]).filter(v => Math.abs(v - (bi + 0.5) * 0.25) <= 0.4).sort((a, b2) => a - b2);
  const lid = near[near.length >> 1];
  if (near.length < sq.length * 0.35 || !(lid > 3)) { stats.notFlat++; return; }
  // Plant: squares 1–20 m over the roof, in 8-connected patches.
  const key = (x, y) => y * W1 + x, plant = new Map();
  for (const s of sq) if (s[2] >= lid + 1 && s[2] <= lid + 20) plant.set(key(s[0], s[1]), s);
  const seen = new Set(), patches = [];
  for (const [c0] of plant) {
    if (seen.has(c0)) continue;
    const st = [c0], p = []; seen.add(c0);
    while (st.length) {
      const c = st.pop(), s = plant.get(c); p.push(s);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const n = c + j * W1 + i; if (plant.has(n) && !seen.has(n)) { seen.add(n); st.push(n); } }
    }
    if (p.length >= 4) patches.push(p);
  }
  // Squared to the longest wall.
  const r0 = rings[0]; let L = 0, ang = 0;
  for (let i = 0, n = r0.length / 2; i < n; i++) { const j = (i + 1) % n, dx = r0[2 * j] - r0[2 * i], dy = r0[2 * j + 1] - r0[2 * i + 1], l = Math.hypot(dx, dy); if (l > L) { L = l; ang = Math.atan2(dy, dx); } }
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const boxes = [], shapes = [];
  // What a box 2.5 m or taller really is: on a 0.5 m grid squared to the walls, the squares over the roof by a metre or
  // more within its box (and 0.75 m round it), closed and opened, their largest 4-connected patch traced (0.35 m). Where a part stands 1.8 m or more
  // over the patch's lower third (a lift overrun on a plant room, a tank on its stand) and covers 6 m² or more, that
  // part is a second outline standing on the first. Heights are each part's 80th percentile. Null when the outline
  // would leave the footprint or is under 4 m²: the box stays.
  const shapeOf = (bi, cu, cv, eu, ev) => {
    // a grid of 0.5 m squared to the walls (u along the longest wall), so traced edges run along and across it
    const NA = Math.ceil(eu * 4) + 2, NB2 = Math.ceil(ev * 4) + 2, at = (a, c) => c * NA + a;
    const val = new Float32Array(NA * NB2).fill(NaN), m0 = new Uint8Array(NA * NB2);
    const toXY = (a, c) => { const u = cu - eu + (a - 0.5) / 2, v = cv - ev + (c - 0.5) / 2; return [u * ux - v * uy, u * uy + v * ux]; };
    for (let c = 1; c < NB2 - 1; c++) for (let a = 1; a < NA - 1; a++) {
      const [px, py] = toXY(a + 0.5, c + 0.5);
      if (!pointInRings(px, py, rings) || edgeDist(px, py, b.rings) < 0.6) continue;
      const i = Math.floor(px * 2), j = Math.floor(py * 2); if (i < 1 || j < 1 || i >= G2 - 1 || j >= H1 * 2 - 1) continue;
      const v = med05(i, j) - b.base;
      if (v >= lid + 1 && v <= lid + 20) { val[at(a, c)] = v; m0[at(a, c)] = 1; }
    }
    // close then open (3 × 3): fills notches and drops spurs, so the outline is the plant's, not the points' speckle
    const morph = (src, keep) => { const o = new Uint8Array(src.length);
      for (let c = 1; c < NB2 - 1; c++) for (let a = 1; a < NA - 1; a++) { let n = 0; for (let dc = -1; dc <= 1; dc++) for (let da = -1; da <= 1; da++) n += src[at(a + da, c + dc)]; o[at(a, c)] = keep(n) ? 1 : 0; }
      return o; };
    const m = morph(morph(morph(morph(m0, n => n > 0), n => n === 9), n => n === 9), n => n > 0);
    // largest 4-connected patch
    let best = [];
    const seen = new Uint8Array(NA * NB2);
    for (let c0 = 0; c0 < m.length; c0++) {
      if (!m[c0] || seen[c0]) continue;
      const st = [c0], pc = []; seen[c0] = 1;
      while (st.length) { const c = st.pop(); pc.push(c); for (const d of [1, -1, NA, -NA]) if (m[c + d] && !seen[c + d]) { seen[c + d] = 1; st.push(c + d); } }
      if (pc.length > best.length) best = pc;
    }
    if (best.length < 16) return null;
    const outline = cs => {
      const rs = traceSquares(cs.map(c => [c % NA, (c / NA) | 0]), NA, 0.7, 16);
      if (!rs.length) return null;
      let r = rs[0], ra = 0;
      for (const q2 of rs) { const ar = Math.abs(ringArea(q2)); if (ar > ra) { ra = ar; r = q2; } }
      const out2 = [];
      for (let n = 0; n < r.length; n += 2) { const [x, y] = toXY(r[n], r[n + 1]); if (!pointInRings(x, y, rings)) return null; out2.push(r1(x), r1(y)); }
      return out2;
    };
    const hOf = cs => cs.map(c => val[c]).filter(v => v === v).sort((a, b2) => a - b2);
    const hs = hOf(best), body = q(hs, 0.33);
    const up = best.filter(c => val[c] >= body + 1.8);
    const two = up.length * 0.25 >= 6 && up.length < best.length * 0.7;
    const ring = outline(best); if (!ring) return null;
    const hLow = q(two ? hs.filter(v => v < body + 1.8) : hs, 0.8) - lid;
    let ringUp = null, hUp = 0;
    if (two) {
      const mu = new Uint8Array(NA * NB2); for (const c of up) mu[c] = 1;
      const mo = morph(morph(mu, n => n === 9), n => n > 0), upc = [];
      for (let c = 0; c < mo.length; c++) if (mo[c]) upc.push(c);
      if (upc.length >= 24) { ringUp = outline(upc); hUp = q(hOf(up), 0.8) - lid; }
    }
    if (!(hLow >= 1)) return null;
    return [bi, ring, r1(Math.min(14, hLow)), ringUp, ringUp ? r1(Math.min(20, hUp)) : 0];
  };
  const boxOf = (p, depth) => {
    const us = p.map(s => (s[0] + 0.5) * ux + (s[1] + 0.5) * uy), vs = p.map(s => -(s[0] + 0.5) * uy + (s[1] + 0.5) * ux);
    let u0 = Math.min(...us) - 0.5, u1 = Math.max(...us) + 0.5, v0 = Math.min(...vs) - 0.5, v1 = Math.max(...vs) + 0.5;
    if (p.length / ((u1 - u0) * (v1 - v0)) < 0.55 && p.length >= 24 && depth < 3) {
      const alongU = u1 - u0 >= v1 - v0, key2 = alongU ? us : vs, m = key2.slice().sort((a, b2) => a - b2)[key2.length >> 1];
      const a = p.filter((_, i) => key2[i] < m), c = p.filter((_, i) => key2[i] >= m);
      if (a.length >= 4) boxOf(a, depth + 1);
      if (c.length >= 4) boxOf(c, depth + 1);
      return;
    }
    const h = q(p.map(s => s[2]).sort((a, b2) => a - b2), 0.8) - lid;
    for (let t = 0; t < 4; t++) {                                   // shrink until it stands inside the footprint
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, hu = (u1 - u0) / 2, hv = (v1 - v0) / 2;
      if (hu < 0.5 || hv < 0.5) return;
      const pt = (su, sv) => [(cu + su * hu) * ux - (cv + sv * hv) * uy, (cu + su * hu) * uy + (cv + sv * hv) * ux];
      if ([[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([su, sv]) => pointInRings(...pt(su * 0.98, sv * 0.98), rings))) {
        const [x, y] = pt(0, 0), hb = r1(Math.min(14, Math.max(0.8, h)));
        boxes.push([r1(x), r1(y), r1(hu), r1(hv), r2(ang), hb]);
        if (hb >= GEO_MIN) { const sh = shapeOf(boxes.length - 1, cu, cv, hu + 0.75, hv + 0.75); if (sh) shapes.push(sh); }
        return;
      }
      u0 += 0.5; u1 -= 0.5; v0 += 0.5; v1 -= 0.5;
    }
  };
  for (const p of patches) boxOf(p, 0);
  out[k] = shapes.length ? [r1(lid), boxes, shapes] : [r1(lid), boxes];
  stats.shapes += shapes.length; stats.two += shapes.filter(sh => sh[3]).length;
  stats.roofs++; if (!boxes.length) stats.bare++; stats.boxes += boxes.length;
  if (STATS) console.log(k, b.name || "", `h ${b.h} roof ${r1(lid)} plant ${boxes.length} (${boxes.map(x => x[5]).join(" ")})`);
});
console.log(`roofs measured flat: ${stats.roofs} (${stats.bare} bare), plant boxes ${stats.boxes} (${stats.shapes} traced at 0.5 m, ${stats.two} in two levels); not flat ${stats.notFlat}, too few points ${stats.few}`);
if (!DRY) {
  const json = JSON.stringify({ note: "Roof level and plant boxes from the State of Queensland's 2019 LiDAR (CC BY 4.0), by tools/cbd/roofplant.mjs. Building indices as buildings.json.", roofs: out });
  fs.writeFileSync(new URL("roofplant.json", OUT), json);
  console.log(`wrote roofplant.json, ${(json.length / 1024).toFixed(0)} KB`);
}
