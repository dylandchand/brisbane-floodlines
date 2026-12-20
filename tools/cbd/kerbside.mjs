// The kerbside where the street layout (streets.webp) leaves it plain. Run after cbd:streets and cbd:doors. Writes
// public/data/cbd/kerbside.json. Scenery.
//
//   cross  [x, y, tx, ty, halfWidth, ...]: driveway crossovers, where the kerb is laid back so cars can cross the
//          footpath: each OSM driveway or car park aisle (highway=service with service=driveway, parking_aisle or
//          drive-through: not carriageways in the street layout, so the kerb ran unbroken across them) where it leaves
//          a carriageway, at the point it crosses the kerb line; and in front of each car park entrance in doors.json.
//          t runs along the kerb; the half width is OSM's width / 2, else 2.2 m (2.8 m for a car park aisle), and the
//          entrance's own half width.
//   lanes  [{ s, k, o, p: [x, y, ...] }]: on-road cycle markings from OSM's road tags (cycleway, cycleway:both,
//          cycleway:left, cycleway:right): k 1 a painted bicycle lane, 2 a shared lane (pictograms only); s +1 on the
//          way's left, −1 on its right; o the lane's middle from the centreline (m): the kerb-to-kerb half width
//          (tools/cbd/roads.mjs, as streets.webp) less the 0.4 m channel and half a 1.5 m lane (1 m for shared lanes).
//          p the way's centreline. Bridges, tunnels and ways off the tile are left out.
import fs from "fs";
import sharp from "sharp";
import { OUT, W1, H1 } from "./lidar.mjs";
import { readOsm, wayCoords } from "./osm.mjs";
import { AREA, toLocal } from "./area.mjs";
import { carriageway, underBridge } from "./roads.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url);
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const osm = readOsm(new URL("osm.xml", RAW).pathname.slice(1));
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const C = st.info.channels;
const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 ? j * W1 + i : -1; };
const kerb = (x, y) => {
  const fx = x - 0.5, fy = y - 0.5, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const v = (a, b) => { const p = at(a + 0.5, b + 0.5); return p < 0 ? -4 : st.data[p * C] / 255 * 16 - 4; };
  return (v(i, j) * (1 - tx) + v(i + 1, j) * tx) * (1 - ty) + (v(i, j + 1) * (1 - tx) + v(i + 1, j + 1) * tx) * ty;
};
const grad = (x, y) => { const gx = kerb(x + 1, y) - kerb(x - 1, y), gy = kerb(x, y + 1) - kerb(x, y - 1), L = Math.hypot(gx, gy); return L > 0.2 ? [gx / L, gy / L] : null; };
const DRIVE = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
  "service", "busway", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]);
const atGrade = underBridge(osm, wayCoords, toLocal);
const off = (t, id) => (t.tunnel && t.tunnel !== "no") || ((+t.layer < 0 || t.covered === "yes") && !atGrade.has(id)) || (t.bridge && t.bridge !== "no");
const carriage = t => DRIVE.has(t.highway) && !(t.highway === "service" && t.service && t.service !== "alley");
const inTile = ([x, y]) => x >= 0 && y >= 0 && x <= AREA.W && y <= AREA.H;

// Nodes on carriageways.
const onRoad = new Set();
for (const w of osm.ways.values()) if (carriage(w.tags) && !off(w.tags, w.id)) for (const n of w.nds) onRoad.add(n);

const cross = [], stats = { drive: 0, carpark: 0, lane: 0, shared: 0, laneM: 0 };
// Along a polyline from its start, the first point where the kerb distance turns positive (onto the footpath), within
// `max` m; the point stepped back onto the kerb line.
function kerbCrossing(pts, max = 15) {
  let s = 0;
  for (let k = 0; k + 1 < pts.length && s < max; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay);
    for (let d = 0; d < L && s + d < max; d += 0.25) {
      const x = ax + (bx - ax) * d / L, y = ay + (by - ay) * d / L;
      if (kerb(x, y) >= 0) return [x, y];
    }
    s += L;
  }
  return null;
}
const addCross = (x, y, hw) => {
  const g = grad(x, y); if (!g) return false;
  // Not twice at one place.
  for (let k = 0; k < cross.length; k += 5) if (Math.hypot(cross[k] - x, cross[k + 1] - y) < 2) return false;
  cross.push(r2(x), r2(y), r3(-g[1]), r3(g[0]), r1(hw));
  return true;
};
for (const w of osm.ways.values()) {
  const t = w.tags;
  if (t.highway !== "service" || !["driveway", "parking_aisle", "drive-through"].includes(t.service) || off(t, w.id) || t.access === "no") continue;
  const c = wayCoords(osm, w); if (!c) continue;
  const pts = c.map(ll => toLocal(...ll));
  const hw = Math.min(4, Math.max(1.5, (parseFloat(t.width) || (t.service === "parking_aisle" ? 5.6 : 4.4)) / 2));
  for (const [end, list] of [[w.nds[0], pts], [w.nds[w.nds.length - 1], pts.slice().reverse()]]) {
    if (!onRoad.has(end) || !inTile(list[0]) || kerb(...list[0]) > 0) continue;
    const p = kerbCrossing(list);
    if (p && addCross(p[0], p[1], hw)) stats.drive++;
  }
}
// Car park entrances: out from the wall to the kerb.
const D = JSON.parse(fs.readFileSync(new URL("doors.json", OUT)));
for (let i = 0; i < D.carparks.length; i += 5) {
  const [x, y, nx, ny, w] = D.carparks.slice(i, i + 5);
  let p = null;
  for (let d = 0.5; d < 14; d += 0.25) if (kerb(x + nx * d, y + ny * d) <= 0) { p = [x + nx * (d - 0.25), y + ny * (d - 0.25)]; break; }
  if (p && addCross(p[0], p[1], w / 2 + 0.6)) stats.carpark++;
}

// Cycle markings on carriageways.
const lanes = [];
const kindOf = v => v === "lane" ? 1 : v === "shared_lane" ? 2 : 0;
for (const w of osm.ways.values()) {
  const t = w.tags;
  if (!carriage(t) || off(t, w.id)) continue;
  let L = kindOf(t.cycleway), R = L;
  if (t["cycleway:both"]) L = R = kindOf(t["cycleway:both"]);
  if (t["cycleway:left"]) L = kindOf(t["cycleway:left"]);
  if (t["cycleway:right"]) R = kindOf(t["cycleway:right"]);
  if (!L && !R) continue;
  const c = wayCoords(osm, w); if (!c) continue;
  const pts = c.map(ll => toLocal(...ll)); if (!pts.some(inTile)) continue;
  const { k } = carriageway(t);
  for (const [s, kind] of [[1, L], [-1, R]]) {
    if (!kind) continue;
    lanes.push({ s, k: kind, o: r2(k / 2 - 0.4 - (kind === 1 ? 0.75 : 1.0)), p: pts.flatMap(q => [r1(q[0]), r1(q[1])]) });
    stats[kind === 1 ? "lane" : "shared"]++;
    if (kind === 1) for (let i = 1; i < pts.length; i++) stats.laneM += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
}
fs.writeFileSync(new URL("kerbside.json", OUT), JSON.stringify({ sources: "© OpenStreetMap contributors (ODbL 1.0)", cross, lanes }));
console.log(`kerbside.json: ${(fs.statSync(new URL("kerbside.json", OUT)).size / 1024).toFixed(0)} KB`);
console.log(`crossovers ${stats.drive} at driveways and car park aisles, ${stats.carpark} at car park entrances; cycle lanes on ${stats.lane} sides of ways (${(stats.laneM / 1000).toFixed(1)} km), shared lanes on ${stats.shared}`);
