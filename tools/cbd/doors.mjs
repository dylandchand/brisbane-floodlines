// Where buildings meet the street: what stands at their doors. Run after cbd:footpath (its awnings) and cbd:places
// (addresses.json). Writes public/data/cbd/doors.json. Scenery, drawn by src/world/doors.js.
//
//   canopies [x, y, nx, ny, width, depth, kind, ...]: an entry canopy over a building's main door (buildings.json
//            `door`: the middle of the wall facing the street, n outward), by rule: offices, hotels, flats, civic and
//            education buildings 12 m or taller (seven in ten offices and hotels, half the rest; not heritage, car
//            parks or shops), never where the LiDAR saw an awning along that wall within 3 m of the door. Width
//            4.5–7 m, depth 1.8–2.6 m but at least 1.2 m short of the kerb. kind 1 steel, 2 glass, 3 the wall's own
//            colour (a slab).
//   numbers  [x, y, nx, ny, "label", ...]: a street number beside the door, from OSM's addr:housenumber
//            (addresses.json): an address point within 30 m of the door, inside or beside that building; the number
//            only ("123", "12A", "1-5"), not the street.
//   carparks [x, y, nx, ny, width, ...]: car park entrances (OSM amenity=parking_entrance) moved onto the nearest
//            building wall within 8 m, n out of the wall; width 6 m (3.5 m for a one-lane entrance: OSM's
//            parking_entrance on a footway or a driveway width under 5 m isn't known, so all are 6 m but those
//            tagged one-way, 3.5 m). Entrances underground or inside are left out, and those with a ramp in open ground (ramps.mjs).
//   signs    [height, way, own, ...]: the same entrances' signed height (m, 0 not known), 0 both ways, 1 in, 2 out, and 1 if not for the public
import fs from "fs";
import sharp from "sharp";
import { OUT, W1, H1 } from "./lidar.mjs";
import { readOsm } from "./osm.mjs";
import { AREA, toLocal } from "./area.mjs";
import { frames, off as offRamp } from "./ramps.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url);
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const B = JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)));
const F = JSON.parse(fs.readFileSync(new URL("footpath.json", OUT)));
const A = JSON.parse(fs.readFileSync(new URL("addresses.json", OUT))).addresses;
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const C = st.info.channels;
const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 ? j * W1 + i : -1; };
const kerb = (x, y) => { const p = at(x, y); return p < 0 ? 12 : st.data[p * C] / 255 * 16 - 4; };
// Distance from a door out along its normal to the kerb line (up to 12 m).
const toKerb = (x, y, nx, ny) => { for (let d = 0.5; d <= 12; d += 0.25) if (kerb(x + nx * d, y + ny * d) <= 0) return d; return 12; };
// A seeded number per building, so reruns place the same canopies.
const hash = k => { let h = (k + 1) * 2654435761 >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
const awnNear = (x, y, nx, ny) => (F.awnings || []).some(([, x0, y0, x1, y1, ax, ay]) => {
  if (ax * nx + ay * ny < 0.8) return false;
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1, t = Math.max(0, Math.min(L, ((x - x0) * dx + (y - y0) * dy) / L));
  return Math.hypot(x0 + dx / L * t - x, y0 + dy / L * t - y) < 3;
});

const canopies = [], numbers = [], carparks = [], signs = [], stats = { ramp: 0, canopy: 0, awning: 0, number: 0, carpark: 0, cpFar: 0 };
const numOf = label => { const m = /^(\d+[A-Za-z]?(?:[-–]\d+[A-Za-z]?)?)\s/.exec(label); return m ? m[1].replace("–", "-") : null; };
const used = new Set();
B.forEach((b, k) => {
  if (!b.door || b.part || b.hidden) return;
  const [x, y, nx, ny] = b.door;
  // Street number: the nearest address inside this outline or within 6 m of its door, within 30 m.
  let best = null, bd = 30;
  A.forEach((a, i) => {
    if (used.has(i)) return;
    const n = numOf(a[0]); if (!n) return;
    const d = Math.hypot(a[1] - x, a[2] - y);
    if (d < bd && (inRing(b.rings[0], a[1], a[2]) || d < 6)) { bd = d; best = [i, n]; }
  });
  if (best) { used.add(best[0]); numbers.push(r2(x), r2(y), r3(nx), r3(ny), best[1]); stats.number++; }
  const old = (b.her && !(b.yr >= 1940)) || b.yr < 1940, use = b.use;
  if (old || use === "park" || use === "ret" || b.shop || b.h < 12) return;
  const share = use === "off" || use === "hotel" ? 0.7 : use === "res" || use === "civ" || use === "edu" || !use ? 0.5 : 0;
  const r = hash(k);
  if (r >= share) return;
  if (awnNear(x, y, nx, ny)) { stats.awning++; return; }
  const room = toKerb(x, y, nx, ny) - 1.2, depth = Math.min(1.8 + hash(k + 7) * 0.8, room);
  if (depth < 1.2) return;
  const width = 4.5 + hash(k + 13) * 2.5, kind = 1 + Math.floor(hash(k + 21) * 3);
  canopies.push(r2(x), r2(y), r3(nx), r3(ny), r2(width), r2(depth), kind); stats.canopy++;
});

// Car park entrances onto the nearest outer wall within 8 m.
const osm = readOsm(new URL("osm.xml", RAW).pathname.slice(1));
const edges = [];
B.forEach(b => { if (b.part || b.hidden) return; const r = b.rings[0]; for (let i = 0; i + 3 < r.length; i += 2) edges.push([r[i], r[i + 1], r[i + 2], r[i + 3], r]); });
// What the map says of each: its signed height, which way the cars go, and whether it is for the public. An entrance with a ramp of its own in open
// ground is ramps.mjs's. Two side by side on one wall are one.
const waysAt = new Map(); for (const w of osm.ways.values()) if (w.tags.highway) { const r = w.nodes || w.refs || w.nds; r.forEach((id, k) => { if (osm.nodeTags.get(id)?.amenity === "parking_entrance") (waysAt.get(id) || waysAt.set(id, []).get(id)).push([w.tags, k === 0 ? "first" : k === r.length - 1 ? "last" : "middle"]); }); }
const under = t => (t.tunnel && t.tunnel !== "no") || t.covered === "yes" || +t.layer < 0, ramps = frames(AREA.W, AREA.H), found = [];
for (const [id, t] of osm.nodeTags) {
  if (t.amenity !== "parking_entrance" || t.location === "underground" || t.indoor === "yes" || +t.level < 0 || +t.layer < 0) continue;
  const ll = osm.nodes.get(id); if (!ll) continue;
  const [px, py] = toLocal(...ll);
  if (px < 0 || py < 0 || px > AREA.W || py > AREA.H) continue;
  if (ramps.some(r => offRamp(r, px, py) < 4)) { stats.ramp++; continue; }
  const ws = waysAt.get(id) || [], one = ws.find(([w]) => w.oneway === "yes"), way = !one ? "both" : (one[1] === "last") !== !!under(one[0]) ? "in" : "out", width = one ? 3.5 : 6;
  const h = parseFloat(t.maxheight || ws.map(([w]) => w.maxheight).find(Boolean)) || 0, own = [t.access, ...ws.map(([w]) => w.access)].some(a => a === "private" || a === "no") ? 1 : 0;
  let best = null, bd = 8;
  for (const [x0, y0, x1, y1, ring] of edges) {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy); if (L < 4) continue;
    const edge = Math.min(L / 2, Math.min(width, L - 1) / 2 + 0.5), t2 = Math.max(edge, Math.min(L - edge, ((px - x0) * dx + (py - y0) * dy) / L)), qx = x0 + dx / L * t2, qy = y0 + dy / L * t2, d = Math.hypot(px - qx, py - qy);
    if (d >= bd) continue;
    // Outward: the side of the edge away from the ring's inside.
    let nx = -dy / L, ny = dx / L;
    if (inRing(ring, qx + nx * 0.3, qy + ny * 0.3)) { nx = -nx; ny = -ny; }
    // (A building drawn inside a larger one's outline, as in the Convention Centre's, has no street in front of it.)
    if ([1, 3].some(u => B.some(b => !b.part && !b.hidden && b.rings[0] !== ring && inRing(b.rings[0], qx + nx * u, qy + ny * u)))) continue;
    bd = d; best = [qx, qy, nx, ny, Math.min(width, L - 1)];
  }
  if (!best) { stats.cpFar++; continue; }
  const [x, y, nx, ny, w] = best, by = found.find(f => f.nx * nx + f.ny * ny > 0.99 && Math.abs((f.x - x) * nx + (f.y - y) * ny) < 0.5 && Math.hypot(f.x - x, f.y - y) < (f.w + w) / 2 + 0.6);
  if (by) { const tx = -by.ny, ty = by.nx, a = (x - by.x) * tx + (y - by.y) * ty, lo = Math.min(-by.w / 2, a - w / 2), hi = Math.max(by.w / 2, a + w / 2); by.x += tx * (lo + hi) / 2; by.y += ty * (lo + hi) / 2; by.w = Math.min(7, hi - lo); by.way = "both"; by.h = by.h && h ? Math.min(by.h, h) : by.h || h; by.own &= own; continue; }
  found.push({ x, y, nx, ny, w, h, way, own });
}
for (const f of found) { carparks.push(r2(f.x), r2(f.y), r3(f.nx), r3(f.ny), r2(f.w)); signs.push(f.h > 1.5 && f.h < 3 ? f.h : 0, ["both", "in", "out"].indexOf(f.way), f.own); stats.carpark++; }
fs.writeFileSync(new URL("doors.json", OUT), JSON.stringify({ sources: "© OpenStreetMap contributors (ODbL 1.0); State of Queensland LiDAR 2019 (CC BY 4.0)", canopies, numbers, carparks, signs }));
console.log(`doors.json: ${(fs.statSync(new URL("doors.json", OUT)).size / 1024).toFixed(0)} KB`);
console.log(`canopies ${stats.canopy} (${stats.awning} doors already under an awning), street numbers ${stats.number}, car park entrances ${stats.carpark} (${stats.cpFar} with no wall within 8 m, ${stats.ramp} with a ramp of their own)`);
