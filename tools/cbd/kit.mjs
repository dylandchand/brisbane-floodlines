// The footpath kit, from OpenStreetMap's points and Council's bicycle racks (cbd:fetch bikeracks): the boxes, rails
// and posts that stand on a real footpath and that the street furniture so far (footpath.mjs, plazas.mjs,
// streetlife.mjs) leaves out. Run after cbd:footpath and cbd:streets. Writes public/data/cbd/kit.json. Scenery.
//
//   items  [kind, x, y, a, p, ...] in local metres; a the angle its front faces (radians, from local x toward y),
//          p a number per kind:
//     1 street cabinet (OSM man_made=street_cabinet: signal controllers, telecoms), p 0
//     2 bicycle rack, p the number of hoops: Council's racks by RACK_TYPE ("3x Holding rail" 3 hoops, "8 Bay rack"
//       4), OSM's bicycle_parking by capacity / 2 where no Council rack stands within 5 m
//     3 drinking fountain (amenity=drinking_water), 4 post box (amenity=post_box), 5 payphone (amenity=telephone)
//     6 picnic table (leisure=picnic_table), 7 barbecue (amenity=bbq)
//     8 CCTV camera (man_made=surveillance with a camera), p 0 on its own pole, 1 on a wall (OSM camera:mount, else
//       a wall within 1.5 m), the front facing away from the wall
//     9 recycling bin (amenity=recycling), 10 map or noticeboard (tourism=information, information=map or board),
//     11 fingerpost (information=guidepost), 12 artwork (tourism=artwork, a statue or sculpture), p a size 1–3,
//     13 memorial (historic=memorial: a stone, a stele or a war memorial; not plaques), 14 flagpole (man_made=flagpole)
//
// Left out: anything tagged indoors, covered, on a level, in a tunnel or on a roof; points inside a drawn building or
// in the river; ceiling cameras; what plazas.mjs already draws (artworks, bubblers and payphones within 1.5 m of one
// of its own). A point on the carriageway is moved behind the kerb (0.7 m). Where each is comes from OSM and
// Council; how each looks is a rule.
import fs from "fs";
import sharp from "sharp";
import { OUT, W1, H1 } from "./lidar.mjs";
import { fillRings } from "./raster.mjs";
import { readOsm } from "./osm.mjs";
import { AREA, toLocal } from "./area.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url);
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const osm = readOsm(new URL("osm.xml", RAW).pathname.slice(1));
const st = await sharp(new URL("streets.webp", OUT).pathname.slice(1)).raw().toBuffer({ resolveWithObject: true });
const C = st.info.channels;
const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i >= 0 && j >= 0 && i < W1 && j < H1 ? j * W1 + i : -1; };
const kerb = (x, y) => {
  const fx = x - 0.5, fy = y - 0.5, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const v = (a, b) => { const p = at(a + 0.5, b + 0.5); return p < 0 ? 12 : st.data[p * C] / 255 * 16 - 4; };
  return (v(i, j) * (1 - tx) + v(i + 1, j) * tx) * (1 - ty) + (v(i, j + 1) * (1 - tx) + v(i + 1, j + 1) * tx) * ty;
};
const grad = (x, y) => { const gx = kerb(x + 1, y) - kerb(x - 1, y), gy = kerb(x, y + 1) - kerb(x, y - 1), L = Math.hypot(gx, gy); return L > 0.2 ? [gx / L, gy / L] : null; };
const built = new Uint8Array(W1 * H1);
for (const b of JSON.parse(fs.readFileSync(new URL("buildings.json", OUT)))) if (!b.part && !b.hidden) fillRings(b.rings, W1, H1, 1, (i, j) => { built[j * W1 + i] = 1; });
const isBuilt = (x, y) => { const p = at(x, y); return p < 0 || built[p] === 1; };
const grid = fs.readFileSync(new URL("grid.bin", OUT)), NXC = AREA.W / 5, NC = NXC * (AREA.H / 5);
const river = (x, y) => { const i = Math.floor(x / 5), j = Math.floor(y / 5); return i < 0 || j < 0 || i >= NXC || j >= NC / NXC ? true : grid[NC * 2 + j * NXC + i] === 1; };
const GRID = 48.5 * Math.PI / 180;
// The way from a point to the nearest wall within r m (a unit vector), or null.
const wallDir = (x, y, r = 1.5) => {
  let best = null, bd = 1e9;
  for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, c = Math.cos(a), s = Math.sin(a); for (let d = 0.25; d <= r; d += 0.25) if (isBuilt(x + c * d, y + s * d)) { if (d < bd) { bd = d; best = [c, s]; } break; } }
  return best;
};

const plaza = JSON.parse(fs.readFileSync(new URL("footpath.json", OUT))).plaza || [];
const inPlaza = (kind, x, y) => { for (const p of plaza) if (p[0] === kind && Math.hypot(p[1] - x, p[2] - y) < 1.5) return true; return false; };
const items = [], stats = {}, why = { indoors: 0, built: 0, plaza: 0, road: 0 };
const NAMES = { 1: "cabinets", 2: "bike racks", 3: "drinking fountains", 4: "post boxes", 5: "payphones", 6: "picnic tables", 7: "barbecues", 8: "CCTV cameras", 9: "recycling bins", 10: "maps and boards", 11: "fingerposts", 12: "artworks", 13: "memorials", 14: "flagpoles" };

function put(kind, x, y, p = 0, front = null) {
  if (river(x, y)) { why.built++; return; }
  // Off the carriageway: behind the kerb by 0.7 m.
  if (kerb(x, y) < 0.3) {
    for (let k = 0; k < 6; k++) { const d = kerb(x, y) - 0.7, g = grad(x, y); if (!g || Math.abs(d) < 0.05) break; x -= g[0] * d; y -= g[1] * d; }
    if (kerb(x, y) < 0.3) { why.road++; return; }
  }
  if (isBuilt(x, y)) { why.built++; return; }
  // The front faces the road where one is within 12 m, else the CBD's grid.
  let a = GRID;
  if (front) a = Math.atan2(front[1], front[0]);
  else { const g = grad(x, y); if (g && kerb(x, y) < 12) a = Math.atan2(-g[1], -g[0]); }
  items.push(kind, r2(x), r2(y), r3(a), p);
  stats[kind] = (stats[kind] || 0) + 1;
}

// Council's racks first, so OSM's within 5 m of one are left out.
const racks = [];
for (const f of JSON.parse(fs.readFileSync(new URL("bike-racks.geojson", RAW))).features) {
  const [e, n] = f.geometry.coordinates, x = e - AREA.E0, y = AREA.N0 + AREA.H - n;
  if (x < 0 || y < 0 || x > AREA.W || y > AREA.H) continue;
  const t = (f.properties.RACK_TYPE || "").toLowerCase();
  let hoops = 0;
  for (const part of t.split(",")) {
    const m = /(\d+)\s*x/.exec(part), times = m ? +m[1] : 1, bays = /(\d+)\s*bay/.exec(part);
    hoops += bays ? times * Math.ceil(+bays[1] / 2) : times;
  }
  hoops = Math.max(1, Math.min(10, hoops || Math.ceil((f.properties.CAPACITY || 2) / 2)));
  racks.push([x, y]);
  put(2, x, y, hoops);
}
for (const [id, t] of osm.nodeTags) {
  if (t.indoor === "yes" || t.covered === "yes" || t.level || t.location === "underground" || t.location === "roof" || +t.layer < 0 || t.tunnel) { if (t.amenity || t.man_made || t.tourism || t.leisure || t.historic) why.indoors++; continue; }
  const ll = osm.nodes.get(id); if (!ll) continue;
  const [x, y] = toLocal(...ll);
  if (x < 0 || y < 0 || x > AREA.W || y > AREA.H) continue;
  const am = t.amenity, mm = t.man_made;
  if (mm === "street_cabinet") put(1, x, y);
  else if (am === "bicycle_parking") {
    if (racks.some(([rx, ry]) => Math.hypot(rx - x, ry - y) < 5) || t.bicycle_parking === "building" || t.access === "private") continue;
    put(2, x, y, Math.max(1, Math.min(10, Math.ceil((+t.capacity || 4) / 2))));
  }
  else if (am === "drinking_water") { if (inPlaza(6, x, y)) { why.plaza++; continue; } put(3, x, y); }
  else if (am === "post_box") put(4, x, y);
  else if (am === "telephone") { if (inPlaza(7, x, y)) { why.plaza++; continue; } put(5, x, y); }
  else if (t.leisure === "picnic_table") put(6, x, y);
  else if (am === "bbq") put(7, x, y);
  else if (mm === "surveillance" && (t["surveillance:type"] || "camera") === "camera" && t["camera:mount"] !== "ceiling" && t.surveillance !== "indoor") {
    const w = wallDir(x, y), wall = t["camera:mount"] === "wall" || (t["camera:mount"] !== "pole" && t["camera:mount"] !== "street_lamp" && !!w);
    if (wall && w) put(8, x - w[0] * 0.3, y - w[1] * 0.3, 1, [-w[0], -w[1]]);
    else put(8, x, y, 0);
  }
  else if (am === "recycling" && t.recycling_type !== "centre") put(9, x, y);
  else if (t.tourism === "information" && (t.information === "map" || t.information === "board")) put(10, x, y);
  else if (t.tourism === "information" && t.information === "guidepost") put(11, x, y);
  else if (t.tourism === "artwork" && (t.artwork_type === "statue" || t.artwork_type === "sculpture")) {
    if (inPlaza(5, x, y)) { why.plaza++; continue; }
    const n = 1 + (parseInt(id.slice(-2), 10) % 3); put(12, x, y, t.artwork_type === "statue" ? 2 : n === 2 ? 3 : n);   // (2 is drawn as a person: statues only)
  }
  else if (t.historic === "memorial" && t.memorial !== "plaque" && t.tourism !== "artwork") put(13, x, y);
  else if (mm === "flagpole") put(14, x, y);
}
fs.writeFileSync(new URL("kit.json", OUT), JSON.stringify({ sources: "© OpenStreetMap contributors (ODbL 1.0); Brisbane City Council bicycle racks (CC BY 4.0)", items }));
console.log(`kit.json: ${(fs.statSync(new URL("kit.json", OUT)).size / 1024).toFixed(0)} KB, ${items.length / 5} items`);
console.log(Object.entries(stats).map(([k, n]) => `${NAMES[k]} ${n}`).join(", "));
console.log(`left out: indoors or covered ${why.indoors}, in a building or the river ${why.built}, drawn by plazas.mjs ${why.plaza}, on the road with no kerb near ${why.road}`);
