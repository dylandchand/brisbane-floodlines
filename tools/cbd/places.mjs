// Place names for the CBD tile, from OpenStreetMap: named parks and squares (label at the middle of their area
// inside the tile), named neighbourhoods, and named streets as polylines. The page draws them as map labels,
// lists them under "Find a place", and names the street beside a tapped spot. Suburb labels are placed by
// hand: OSM's suburb boundaries reach the API's map call only in pieces, so their areas can't be rebuilt here.
// Also addresses and named buildings for the search (addresses.json).
// Run: node tools/cbd/places.mjs (after cbd:fetch; reads data-raw/cbd/osm.xml) → public/data/cbd/places.json, addresses.json
import fs from "fs";
import { AREA, toLocal } from "./area.mjs";
import { readOsm, areas, wayCoords } from "./osm.mjs";
import { clipRing, pointInRings, ringArea } from "./raster.mjs";

const RAW = new URL("../../data-raw/cbd/", import.meta.url), OUT = new URL("../../public/data/cbd/", import.meta.url);
const W = AREA.W, H = AREA.H, r1 = v => Math.round(v);
const osm = readOsm(new URL("osm.xml", RAW));

// Suburbs, by hand, in local metres (x east of the tile's west edge, y south of its north edge): over the middle
// of each one's land in the tile, clear of the river.
const SUBURBS = [
  ["Brisbane City", 1150, 760], ["South Brisbane", 420, 1480], ["Kangaroo Point", 1780, 1330],
  ["Spring Hill", 980, 110],
];

// Parks, gardens, squares and named neighbourhood areas: label at the polygon centroid of the part inside the
// tile, or, if that falls outside (an L-shaped park), at the vertex-mean nudged to the nearest inside point.
const parks = [];
for (const a of areas(osm, t => t.name && (t.leisure === "park" || t.leisure === "garden" || t.place === "square" || t.place === "neighbourhood"))) {
  const rings = a.outer.map(r => clipRing(r.flatMap(([lon, lat]) => toLocal(lon, lat)), W, H)).filter(r => r.length >= 6);
  if (!rings.length) continue;
  const ha = rings.reduce((s, r) => s + Math.abs(ringArea(r)), 0) / 1e4;
  if (ha < 0.3) continue;
  let cx = 0, cy = 0, A = 0;
  for (const r of rings) for (let k = 0, n = r.length / 2; k < n; k++) {
    const x0 = r[2 * k], y0 = r[2 * k + 1], x1 = r[(2 * k + 2) % r.length], y1 = r[(2 * k + 3) % r.length], f = x0 * y1 - x1 * y0;
    cx += (x0 + x1) * f; cy += (y0 + y1) * f; A += f;
  }
  cx /= 3 * A; cy /= 3 * A;
  if (!pointInRings(cx, cy, rings)) {
    let best = null;
    for (let y = 0; y < H; y += 5) for (let x = 0; x < W; x += 5) if (pointInRings(x, y, rings)) {
      const d = (x - cx) ** 2 + (y - cy) ** 2; if (!best || d < best[2]) best = [x, y, d];
    }
    if (!best) continue;
    [cx, cy] = best;
  }
  const kind = a.tags.place === "neighbourhood" ? "area" : a.tags.place === "square" ? "square" : "park";
  if (!parks.some(p => p.n === a.tags.name && p.ha >= ha)) parks.push({ n: a.tags.name, k: kind, x: r1(cx), y: r1(cy), ha: +ha.toFixed(1) });
}
// Neighbourhoods mapped as points.
const nodeAreas = [];
{
  const text = fs.readFileSync(new URL("osm.xml", RAW), "utf8");
  for (const m of text.matchAll(/<node [^>]*lat="([-\d.]+)" lon="([-\d.]+)"[^>]*>([\s\S]*?)<\/node>/g)) {
    if (!/k="place" v="neighbourhood"/.test(m[3])) continue;
    const name = m[3].match(/k="name" v="([^"]*)"/)?.[1];
    const [x, y] = toLocal(+m[2], +m[1]);
    if (name && x > 0 && y > 0 && x < W && y < H) nodeAreas.push({ n: name, k: "area", x: r1(x), y: r1(y), ha: 0 });
  }
}

// Streets: named carriageways (not bridges or tunnels, which have their own labels or can't be seen), chained by
// name where ways share an end, clipped to the tile, and thinned to 2 m.
const CLASSES = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "pedestrian"]);
const RANK = { motorway: 5, trunk: 5, primary: 4, secondary: 3, tertiary: 2, pedestrian: 2, unclassified: 1, residential: 1, living_street: 1 };
const byName = new Map();
for (const w of osm.ways.values()) {
  const t = w.tags;
  if (!t.name || !CLASSES.has(t.highway) || t.bridge || t.tunnel || t.area === "yes") continue;
  if (!byName.has(t.name)) byName.set(t.name, []);
  byName.get(t.name).push({ nds: w.nds.slice(), rank: RANK[t.highway] });
}
function chain(parts) {
  const out = [];
  while (parts.length) {
    let { nds: line, rank } = parts.shift(), grown = true;
    while (grown) {
      grown = false;
      for (let k = 0; k < parts.length; k++) {
        const p = parts[k].nds, a = line[0], b = line[line.length - 1];
        if (p[0] === b) line = line.concat(p.slice(1));
        else if (p[p.length - 1] === b) line = line.concat(p.slice(0, -1).reverse());
        else if (p[p.length - 1] === a) line = p.concat(line.slice(1));
        else if (p[0] === a) line = p.slice(1).reverse().concat(line);
        else continue;
        rank = Math.max(rank, parts[k].rank); parts.splice(k, 1); grown = true; break;
      }
    }
    out.push({ nds: line, rank });
  }
  return out;
}
function thin(pts, tol) {                          // Douglas-Peucker on [[x, y], ...]
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1], L = Math.hypot(bx - ax, by - ay) || 1;
  let worst = 0, at = 0;
  for (let k = 1; k < pts.length - 1; k++) { const d = Math.abs((bx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (by - ay)) / L; if (d > worst) { worst = d; at = k; } }
  return worst <= tol ? [pts[0], pts[pts.length - 1]] : thin(pts.slice(0, at + 1), tol).slice(0, -1).concat(thin(pts.slice(at), tol));
}
const inside = ([x, y]) => x >= 0 && y >= 0 && x <= W && y <= H;
const streets = [];
for (const [name, parts] of byName) for (const { nds, rank } of chain(parts)) {
  const c = wayCoords(osm, { nds }); if (!c) continue;
  let run = [];
  const flush = () => {
    const pts = thin(run, 2), len = pts.reduce((s, p, k) => (k ? s + Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1]) : 0), 0);
    if (len >= 60) streets.push({ n: name, r: rank, len: r1(len), p: pts.flatMap(p => p.map(r1)) });
    run = [];
  };
  for (const [lon, lat] of c) { const p = toLocal(lon, lat); if (inside(p)) run.push(p); else if (run.length) flush(); }
  if (run.length) flush();
}
streets.sort((a, b) => b.r - a.r || b.len - a.len);

// Addresses and named buildings, for "Find a place": OSM address tags on buildings and other areas (label at the
// middle of the part inside the tile) and on address points; a named building leads with its name.
const addresses = [], seen = new Set();
const addLabel = (t, x, y) => {
  if (!(x > 0 && y > 0 && x < W && y < H)) return;
  const street = t["addr:street"], num = t["addr:housenumber"];
  const addr = street && num ? `${num} ${street}` : "";
  const name = t.building && t.name && t.name !== street ? t.name : "";
  const label = name && addr ? `${name}, ${addr}` : name || addr;
  if (!label || seen.has(label)) return;
  seen.add(label); addresses.push([label, r1(x), r1(y)]);
};
for (const a of areas(osm, t => (t["addr:housenumber"] && t["addr:street"]) || (t.building && t.name))) {
  const rings = a.outer.map(r => clipRing(r.flatMap(([lon, lat]) => toLocal(lon, lat)), W, H)).filter(r => r.length >= 6);
  if (!rings.length) continue;
  let cx = 0, cy = 0, n = 0;
  for (const r of rings) for (let k = 0; k < r.length; k += 2) { cx += r[k]; cy += r[k + 1]; n++; }
  cx /= n; cy /= n;
  if (!pointInRings(cx, cy, rings)) { const r = rings[0]; cx = r[0]; cy = r[1]; }   // an odd shape: a corner of it
  addLabel(a.tags, cx, cy);
}
{
  const text = fs.readFileSync(new URL("osm.xml", RAW), "utf8");
  for (const m of text.matchAll(/<node [^>]*lat="([-\d.]+)" lon="([-\d.]+)"[^>]*>([\s\S]*?)<\/node>/g)) {
    if (!/k="addr:housenumber"/.test(m[3])) continue;
    const t = Object.fromEntries([...m[3].matchAll(/k="([^"]*)" v="([^"]*)"/g)].map(q => [q[1], q[2].replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"')]));
    if (!t["addr:street"]) continue;
    const [x, y] = toLocal(+m[2], +m[1]);
    addLabel(t, x, y);
  }
}
// A bare address that a named building also carries ("123 Eagle Street" beside "Riverside Centre, 123 Eagle
// Street") is dropped: OSM's address point can sit off the building (that one is on the riverbank).
const named = new Set(addresses.map(a => a[0].split(", ").slice(1).join(", ")).filter(Boolean));
for (let k = addresses.length - 1; k >= 0; k--) if (!addresses[k][0].includes(", ") && named.has(addresses[k][0])) addresses.splice(k, 1);
addresses.sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));
fs.writeFileSync(new URL("addresses.json", OUT), JSON.stringify({
  note: "Addresses and building names from © OpenStreetMap contributors (ODbL 1.0). [label, x, y] in local metres: x east of the tile's west edge, y south of its north edge.",
  addresses,
}));
console.log(`addresses.json: ${addresses.length} addresses and named buildings, ${(fs.statSync(new URL("addresses.json", OUT)).size / 1024).toFixed(0)} KB`);

const out = {
  note: "Place names from © OpenStreetMap contributors (ODbL 1.0); suburb label points placed by hand. Local metres: x east of the tile's west edge, y south of its north edge.",
  suburbs: SUBURBS.map(([n, x, y]) => ({ n, k: "suburb", x, y })),
  areas: [...parks, ...nodeAreas.filter(a => !parks.some(p => p.n === a.n))].sort((a, b) => b.ha - a.ha),
  streets,
};
fs.writeFileSync(new URL("places.json", OUT), JSON.stringify(out));
console.log(`places.json: ${out.suburbs.length} suburbs, ${out.areas.length} parks and areas, ${streets.length} street lines (${new Set(streets.map(s => s.n)).size} names), ${(fs.statSync(new URL("places.json", OUT)).size / 1024).toFixed(0)} KB`);
console.log(out.areas.map(a => `${a.n} (${a.k}, ${a.ha} ha) ${a.x},${a.y}`).join("\n"));
