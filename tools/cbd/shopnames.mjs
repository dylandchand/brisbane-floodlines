// Shop names for the shop signs. OSM maps the CBD's shops, cafes, bars and banks as points inside the buildings; each
// named one (its `name`, else `brand`) is listed on the building drawn there as `sn`: [[x, y, name], ...] in local
// metres, and city.js puts the name on the fascia of the shopfront nearest the point (src/world/city.js `placeShops`).
// A point inside an outline drawn by its parts (hidden) goes to the part standing there, which then has shopfronts.
// Tower tiers (tools/cbd/roofs.mjs, `of`) are never given names: they have no ground storey.
//
// build.mjs calls assignShopNames when it writes buildings.json. Run alone (`npm run cbd:shopnames`), it lists the
// names on the current buildings.json in place, keeping everything else as it is (so cbd:roofs need not run again).
import fs from "fs";
import { fileURLToPath } from "url";
import { toLocal } from "./area.mjs";
import { pointInRings } from "./raster.mjs";

// The same kinds of point as build.mjs's `shop` count.
export const SHOPLIKE = ["restaurant", "cafe", "fast_food", "bar", "pub", "bank", "pharmacy", "ice_cream", "food_court", "nightclub", "cinema"];
const r1 = v => Math.round(v * 10) / 10;
// A name as signwriting fits: the first of any alternates ("A / B", "A; B", "Long/Other"; not "AC/DC"), and a long one cut back to whole words
// within 30 characters, dropping a dangling "on", "&", "-" or the like.
const clean = s => {
  let t = s.replace(/\s+/g, " ").split(/\s*[;|]\s*|\s+\/\s+|(?<=\w{4})\/(?=\w{4})/)[0].trim();
  if (t.length > 30) t = t.slice(0, 31).replace(/\s+\S*$/, "");
  return t.replace(/(\s+(on|at|of|the|and|by|in|&|-|–|\+))+$/i, "").replace(/[\s,.:–-]+$/, "").slice(0, 30);
};

// Named shop-like points: [[x, y, name], ...] in local metres.
export function shopPois(osm) {
  const out = [];
  for (const [id, t] of osm.nodeTags) {
    if (!(t.shop || SHOPLIKE.includes(t.amenity))) continue;
    const name = t.name || t.brand, p = osm.nodes.get(id);
    if (name && p) out.push([...toLocal(...p).map(r1), clean(name)]);
  }
  return out;
}

// Lists each point on the building drawn there (see the header). `bs`: buildings.json entries. → number placed.
export function assignShopNames(pois, bs) {
  const box = b => {
    if (!b._box) { const r = b.rings[0]; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); }
      Object.defineProperty(b, "_box", { value: [x0, x1, y0, y1], enumerable: false }); }
    return b._box;
  };
  const inside = (b, x, y) => { const [x0, x1, y0, y1] = box(b); return x >= x0 && x <= x1 && y >= y0 && y <= y1 && pointInRings(x, y, b.rings); };
  for (const b of bs) delete b.sn;
  let n = 0;
  for (const [x, y, name] of pois) {
    let home = bs.find(b => b.of == null && !b.part && !b.hidden && !b.open && inside(b, x, y));
    if (!home) home = bs.find(b => b.of == null && b.part && (b.mh || 0) <= 2 && !b.open && inside(b, x, y));
    if (!home) continue;
    (home.sn ||= []).push([x, y, name]);
    if (home.part && !home.shop) home.shop = 1;
    n++;
  }
  return n;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { readOsm } = await import("./osm.mjs");
  const osm = readOsm(new URL("../../data-raw/cbd/osm.xml", import.meta.url));
  const path = new URL("../../public/data/cbd/buildings.json", import.meta.url), bs = JSON.parse(fs.readFileSync(path));
  const pois = shopPois(osm), n = assignShopNames(pois, bs);
  console.log(`shop names: ${pois.length} named shops, cafes and the like in OSM; ${n} inside a drawn building (${bs.filter(b => b.sn).length} buildings)`);
  if (!process.argv.includes("--dry")) { fs.writeFileSync(path, JSON.stringify(bs)); console.log(`wrote buildings.json (${(fs.statSync(path).size / 1024).toFixed(0)} KB)`); }
}
