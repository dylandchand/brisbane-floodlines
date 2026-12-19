// The edges of places, for drawing only (src/world/edges.js; the model never sees them): fences, walls, retaining
// walls, hedges, guard rails and gates from OpenStreetMap, with the heights of retaining walls read from the 2019
// LiDAR ground. Run after cbd:footpath: npm run cbd:edges. Writes public/data/cbd/edges.json:
//
//   walls   [{ k, t, p: [x, y, h, ...] }] in local metres (x east, y south). k: 1 wall, 2 retaining wall, 3 hedge,
//           4 guard rail, 5 jersey barrier. h at each point: a wall's or hedge's height over the ground (OSM's
//           `height`, else by kind); a retaining wall's step, the 2019 DEM's drop across its line (0.4–6 m; where
//           the DEM shows no step, 0.6 m). Retaining walls carry s: +1 when the low side lies to the right of the
//           way's direction (OSM's rule, checked against the DEM), −1 when to the left. m: material (1 concrete,
//           2 stone or sandstone, 3 brick), t: thickness.
//   fences  [{ s, h, p: [x, y, ...] }]: s style (1 steel palisade, 2 chain-link mesh, 3 timber, 4 glass, 5 stone
//           base with a palisade, 6 tubular railing), h height (OSM's `height`, else by style).
//           pi: masonry piers every pi metres along the run (the fences by hand below).
//   gates   [x, y, along the line ux, uy, kind, width]: kind 1 a gate in a fence or wall (drawn as taller piers), 2 a
//           lift gate (a boom across the way it stands on).
//   steps   [{ w, r, c, p: [x, y, ...] }]: OSM highway=steps (not indoors, covered, in tunnels or raised), w width
//           (OSM's, else 1.8 m), r handrails (0 none, 1 left, 2 right, 3 both, 4 down the middle; OSM handrail=yes
//           is both sides), c OSM's step_count (0 when not given). The page works out the rise from the drawn ground
//           at each end, which the flight has to meet.
//
// By hand (HAND), where OSM maps nothing: Customs House's Queen Street frontage. Wikipedia (Customs House, Brisbane,
// read 20 Dec 2026): "The 1890–91 Moggill sandstone retaining wall carries around the perimeter of the site …
// and incorporates a wrought iron balustrade, masonry piers, stairs". Its line here is a guess: the back of the
// Queen Street footpath (about 4.5 m from the kerb, streets.webp), 6 m out from the building's north-west face,
// round the north corner and 4 m out along the north-east side to the driveway, with an opening in front of the
// portico. The base's and balustrade's heights and the piers' spacing are guesses too.
//
// Lines are cut where they run into a building or a bus shelter, onto a carriageway (streets.webp's kerb field) or over the river
// (no ground in the DEM), and left out on bridges, podiums and roofs (layer or level above 0). Points every 2 m.
// Sources: © OpenStreetMap contributors (ODbL 1.0); State of Queensland LiDAR (CC BY 4.0).
import fs from "fs";
import sharp from "sharp";
import { ground2019, OUT, W1, H1 } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";
import { readOsm, wayCoords } from "./osm.mjs";
import { toLocal } from "./area.mjs";

const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const osm = readOsm(new URL("../../data-raw/cbd/osm.xml", import.meta.url).pathname.slice(1));
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const C = st.info.channels;
const built = new Uint8Array(W1 * H1);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part && !b.hidden) fillRings(b.rings, W1, H1, 1, (i, j) => { built[j * W1 + i] = 1; });
const ground = ground2019();
const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 ? j * W1 + i : -1; };
const kerb = (x, y) => { const p = at(x, y); return p < 0 ? -9 : st.data[p * C] / 255 * 16 - 4; };
const zAt = (x, y) => { const p = at(x, y); return p < 0 ? NaN : ground[p]; };
// The DEM near a point: the mean of the 3 × 3 squares round it that have ground (one stray square doesn't decide).
const zNear = (x, y) => { let s = 0, n = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const z = zAt(x + di, y + dj); if (z === z) { s += z; n++; } } return n ? s / n : NaN; };
// Bus shelters (footpath.json, written by cbd:footpath): a fence mapped through one stops short of it.
const shelters = [];
{ const F = JSON.parse(fs.readFileSync(new URL("footpath.json", OUT))); for (const [x, y, , , sh] of F.stops || []) if (sh) shelters.push([x, y]); }
const nearShelter = (x, y) => shelters.some(([sx, sy]) => Math.hypot(sx - x, sy - y) < 2.6);
const ok = (x, y, road = false) => { const p = at(x, y); return p >= 0 && !built[p] && (road || kerb(x, y) > -0.3) && ground[p] === ground[p] && !nearShelter(x, y); };

// A polyline cut into points every `step` m (its own vertices kept), then into the runs whose points are all fine.
function runs(pts, road = false, step = 2) {
  const d = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(L / step));
    for (let i = 0; i < n; i++) d.push([ax + (bx - ax) * i / n, ay + (by - ay) * i / n]);
  }
  d.push(pts[pts.length - 1]);
  const out = []; let cur = [];
  for (let k = 0; k < d.length; k++) {
    // A point is fine, and so is the middle of the step to the next (a short run across a corner of a building isn't).
    const good = ok(...d[k], road) && (k === d.length - 1 || ok((d[k][0] + d[k + 1][0]) / 2, (d[k][1] + d[k + 1][1]) / 2, road));
    if (good) cur.push(d[k]); else { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out.filter(r => { let L = 0; for (let k = 1; k < r.length; k++) L += Math.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]); return L >= 1.5; });
}
// The unit direction along a run at point k (from its neighbours).
const dirAt = (r, k) => { const a = r[Math.max(0, k - 1)], b = r[Math.min(r.length - 1, k + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
const num = v => { const n = parseFloat(String(v || "").replace(",", ".")); return n > 0 && n < 30 ? n : null; };
const raised = t => (+t.layer > 0) || (+t.level > 0) || t.bridge === "yes" || t.location === "roof" || t.location === "underground" || (+t.layer < 0);
const material = t => { const m = (t.material || t.wall || "").toLowerCase(); return /stone|sandstone|masonry|granite|rock/.test(m) ? 2 : /brick/.test(m) ? 3 : 1; };

const walls = [], fences = [], gates = [], stats = { wall: 0, retaining: 0, hedge: 0, rail: 0, jersey: 0, fence: 0, gate: 0, lift: 0, cut: 0, steps: [] };
const lineLen = r => { let L = 0; for (let k = 1; k < r.length; k++) L += Math.hypot(r[k][0] - r[k - 1][0], r[k][1] - r[k - 1][1]); return L; };
const onBarrier = new Map();   // node id → the barrier way's points and the index, for gates in fences
for (const w of osm.ways.values()) {
  const t = w.tags, b = t.barrier;
  if (!["fence", "wall", "retaining_wall", "hedge", "guard_rail", "jersey_barrier", "city_wall", "handrail"].includes(b) || raised(t)) continue;
  if (b === "handrail") continue;   // handrails come with the steps
  const c = wayCoords(osm, w); if (!c) continue;
  const pts = c.map(ll => toLocal(...ll));
  w.nds.forEach((id, k) => onBarrier.set(id, { pts, k }));
  const H = num(t.height);
  for (const r of runs(pts, b === "guard_rail" || b === "jersey_barrier")) {   // rails and barriers stand on the road's edge
    const L = lineLen(r);
    if (b === "fence") {
      const ft = (t.fence_type || "").toLowerCase(), mat = (t.material || "").toLowerCase();
      const s = /glass/.test(ft + mat) ? 4 : /chain|mesh|wire|net|pole/.test(ft) ? 2 : /wood|pal|board|timber|picket/.test(ft + mat) ? 3
        : /stone|brick|masonry/.test(ft + mat) ? 5 : /railing|bar|metal|steel|iron|palisade/.test(ft + mat) ? 1 : 1;
      const h = H ?? { 1: 1.2, 2: 1.8, 3: 1.6, 4: 1.1, 5: 1.4, 6: 1.1 }[s];
      fences.push({ s, h: r1(Math.min(h, 3)), p: r.flatMap(q => [r1(q[0]), r1(q[1])]) });
      stats.fence += L;
    } else if (b === "retaining_wall") {
      // The step: at each point, the DEM 2.5 m to either side; OSM's rule puts the low side on the right. Where
      // most points say otherwise, the DEM wins.
      const hs = [], sides = [];
      r.forEach((q, k) => {
        const [ux, uy] = dirAt(r, k), rx = -uy, ry = ux;   // right of the direction, with y south: (−uy, ux)
        const zr = zNear(q[0] + rx * 2.5, q[1] + ry * 2.5), zl = zNear(q[0] - rx * 2.5, q[1] - ry * 2.5);
        if (zr === zr && zl === zl) { hs.push(Math.abs(zl - zr)); sides.push(zl > zr ? 1 : -1); } else hs.push(NaN);
      });
      const s = sides.reduce((a, b) => a + b, 0) >= 0 ? 1 : -1;
      const good = hs.filter(h => h === h).sort((a, b) => a - b), med = good.length ? good[good.length >> 1] : NaN;
      const hOf = h => r1(Math.min(6, Math.max(0.4, h === h && h > 0.25 ? h : med === med && med > 0.25 ? med : 0.6)));
      walls.push({ k: 2, t: 0.3, m: material(t), s, p: r.flatMap((q, k) => [r1(q[0]), r1(q[1]), hOf(hs[k])]) });
      stats.retaining += L; stats.steps.push(med);
    } else {
      const k = { wall: 1, city_wall: 1, hedge: 3, guard_rail: 4, jersey_barrier: 5 }[b];
      const h = H ?? { 1: material(t) === 2 ? 1.0 : 1.2, 3: 1.3, 4: 0.75, 5: 0.82 }[k];
      const thick = { 1: material(t) === 2 ? 0.45 : 0.25, 3: 0.9, 4: 0.3, 5: 0.6 }[k];
      walls.push({ k, t: thick, m: material(t), p: r.flatMap(q => [r1(q[0]), r1(q[1]), r1(Math.min(h, 4))]) });
      stats[{ 1: "wall", 3: "hedge", 4: "rail", 5: "jersey" }[k]] += L;
    }
  }
}
// ---- steps ----
const steps = [];
for (const w of osm.ways.values()) {
  const t = w.tags;
  if (t.highway !== "steps" || raised(t) || t.indoor === "yes" || t.covered === "yes" || t.tunnel) continue;
  const c = wayCoords(osm, w); if (!c) continue;
  const pts = c.map(ll => toLocal(...ll));
  const yes = v => v === "yes" || v === "both";
  const r = t.handrail === "no" ? 0 : yes(t.handrail) ? 3 : (yes(t["handrail:left"]) ? 1 : 0) + (yes(t["handrail:right"]) ? 2 : 0) || (yes(t["handrail:center"]) ? 4 : 0);
  for (const q of runs(pts, false, 1)) {
    steps.push({ w: r1(Math.min(8, num(t.width) ?? 1.8)), r, c: +t.step_count > 0 && +t.step_count < 200 ? +t.step_count : 0, p: q.flatMap(v => [r1(v[0]), r1(v[1])]) });
    stats.stepsM = (stats.stepsM || 0) + lineLen(q);
  }
}

// ---- by hand ----
const HAND = [
  { name: "Customs House", s: 5, h: 1.5, pi: 3.6, p: [[1475.0, 297.5], [1491.5, 283.5], [1506.9, 270.0], [1516.0, 277.5]], gates: [[1493.3, 281.7, 3.2]] },
];
for (const f of HAND) {
  for (const r of runs(f.p)) { fences.push({ s: f.s, h: f.h, pi: f.pi, p: r.flatMap(q => [r1(q[0]), r1(q[1])]) }); stats.fence += lineLen(r); }
  for (const [x, y, w] of f.gates || []) {
    let best = null;
    for (let k = 0; k < f.p.length - 1; k++) { const [ax, ay] = f.p[k], [bx, by] = f.p[k + 1], L = Math.hypot(bx - ax, by - ay); const d = Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / L; if (!best || d < best.d) best = { d, ux: (bx - ax) / L, uy: (by - ay) / L }; }
    gates.push(r1(x), r1(y), r2(best.ux), r2(best.uy), 1, w); stats.gate++;
  }
}

// Gates: on a fence or wall, the line's direction there; lift gates across the way they stand on.
const onWay = new Map();
for (const w of osm.ways.values()) if (w.tags.highway && !raised(w.tags)) { const c = wayCoords(osm, w); if (c) { const pts = c.map(ll => toLocal(...ll)); w.nds.forEach((id, k) => onWay.set(id, { pts, k })); } }
for (const [id, t] of osm.nodeTags) {
  if (t.barrier !== "gate" && t.barrier !== "lift_gate" || raised(t)) continue;
  const ll = osm.nodes.get(id); if (!ll) continue;
  const [x, y] = toLocal(...ll); if (!ok(x, y)) continue;
  const lift = t.barrier === "lift_gate", hit = lift ? onWay.get(id) : onBarrier.get(id) || onWay.get(id);
  if (!hit) continue;
  let [ux, uy] = dirAt(hit.pts, hit.k);
  if (lift || !onBarrier.get(id)) [ux, uy] = [-uy, ux];   // across the way, not along it
  const wdt = num(t.width) ?? (lift ? 4 : 1.2);
  gates.push(r1(x), r1(y), r2(ux), r2(uy), lift ? 2 : 1, r1(Math.min(wdt, 8)));
  stats[lift ? "lift" : "gate"]++;
}

const out = { sources: "© OpenStreetMap contributors (ODbL 1.0); State of Queensland LiDAR 2019 (CC BY 4.0)", walls, fences, gates, steps };
fs.writeFileSync(new URL("edges.json", OUT), JSON.stringify(out));
const med = v => { const w = v.filter(x => x === x).sort((a, b) => a - b); return w.length ? w[w.length >> 1].toFixed(2) : "–"; };
console.log(`edges.json: ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
console.log(`fences ${(stats.fence / 1000).toFixed(2)} km in ${fences.length} runs; walls ${(stats.wall / 1000).toFixed(2)} km; retaining walls ${(stats.retaining / 1000).toFixed(2)} km (median step ${med(stats.steps)} m); hedges ${stats.hedge.toFixed(0)} m; guard rails ${stats.rail.toFixed(0)} m; jersey barriers ${stats.jersey.toFixed(0)} m; gates ${stats.gate}, lift gates ${stats.lift}; steps ${steps.length} flights, ${(stats.stepsM / 1000).toFixed(2)} km, ${steps.filter(q => q.r).length} with handrails`);
