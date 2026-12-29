// Which of OpenStreetMap's areas are green and which are hard ground, by their tags; and its lawns and beds alone, for a file that goes
// out under OpenStreetMap's own licence. (landcover.webp's lawns are partly read off the State's photo, CC BY-NC, so nothing under
// ODbL may be worked out from it.)
import { AREA, toLocal } from "./area.mjs"; import { areas } from "./osm.mjs"; import { fillRings } from "./raster.mjs";
export const isHardSurface = s => s && !["grass", "dirt", "earth", "ground", "mud", "sand", "woodchips", "wood", "unpaved"].includes(s);
export const GREEN = t => !isHardSurface(t.surface) && (
  ["garden", "common", "dog_park", "nature_reserve"].includes(t.leisure) ||
  ["grass", "flowerbed", "recreation_ground", "village_green", "meadow", "forest"].includes(t.landuse) ||
  ["wood", "scrub", "grassland", "heath"].includes(t.natural) ||
  (t.leisure === "pitch" && (!t.surface || t.surface === "grass")));
export const HARD = t => ["parking", "fountain", "bus_station", "motorcycle_parking", "bicycle_parking"].includes(t.amenity) ||
  t.place === "square" || t.highway === "pedestrian" || t["area:highway"] || ["pier", "bridge"].includes(t.man_made) ||
  ["playground", "swimming_pool", "fitness_station", "track"].includes(t.leisure) || ["water", "beach", "sand"].includes(t.natural) ||
  (isHardSurface(t.surface) && !t.landuse && !t.leisure?.match(/park|garden/)) || (t.leisure === "pitch" && isHardSurface(t.surface));
/** OSM's lawns, gardens and beds at 1 m (1 where green and not mapped as hard ground). */
export function osmLawn(osm) {
  const W = AREA.W, H = AREA.H, green = new Uint8Array(W * H), hard = new Uint8Array(W * H);
  const local = c => { const out = []; for (const [lon, lat] of c) out.push(...toLocal(lon, lat)); return out; };
  for (const a of areas(osm, t => GREEN(t) || HARD(t))) { const m = HARD(a.tags) ? hard : green; fillRings([...a.outer, ...a.inner].map(local), W, H, 1, (i, j) => { m[j * W + i] = 1; }); }
  for (let q = 0; q < W * H; q++) if (hard[q]) green[q] = 0;
  return green;
}
