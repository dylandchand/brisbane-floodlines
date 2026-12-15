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
// An entry with no boxes says the roof was measured flat and bare. city.js draws the roof at that level and the
// boxes on it in place of roofKit's. Drawing only: the model never sees it.
// --stats prints each roof; --dry writes nothing.
import fs from "fs";
import { W1, H1, RAW, OUT, median3x3 } from "./lidar.mjs";
import { fillRings, pointInRings, ringArea } from "./raster.mjs";

const STATS = process.argv.includes("--stats"), DRY = process.argv.includes("--dry");
const raw = fs.readFileSync(new URL("roofs-1m.bin", RAW));
const sm = median3x3(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + W1 * H1 * 4)));
const list = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));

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

const out = {}, stats = { roofs: 0, bare: 0, boxes: 0, notFlat: 0, few: 0 };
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
  const boxes = [];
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
        const [x, y] = pt(0, 0);
        boxes.push([r1(x), r1(y), r1(hu), r1(hv), r2(ang), r1(Math.min(14, Math.max(0.8, h)))]);
        return;
      }
      u0 += 0.5; u1 -= 0.5; v0 += 0.5; v1 -= 0.5;
    }
  };
  for (const p of patches) boxOf(p, 0);
  out[k] = [r1(lid), boxes];
  stats.roofs++; if (!boxes.length) stats.bare++; stats.boxes += boxes.length;
  if (STATS) console.log(k, b.name || "", `h ${b.h} roof ${r1(lid)} plant ${boxes.length} (${boxes.map(x => x[5]).join(" ")})`);
});
console.log(`roofs measured flat: ${stats.roofs} (${stats.bare} bare), plant boxes ${stats.boxes}; not flat ${stats.notFlat}, too few points ${stats.few}`);
if (!DRY) {
  const json = JSON.stringify({ note: "Roof level and plant boxes from the State of Queensland's 2019 LiDAR (CC BY 4.0), by tools/cbd/roofplant.mjs. Building indices as buildings.json.", roofs: out });
  fs.writeFileSync(new URL("roofplant.json", OUT), json);
  console.log(`wrote roofplant.json, ${(json.length / 1024).toFixed(0)} KB`);
}
