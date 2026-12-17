// The CBD tile: one box in GDA2020 / MGA zone 56 (EPSG:7856), shared by the fetch and build scripts.
// 2000 m east-west by 2100 m north-south, from North Quay to the Story Bridge and from Spring Hill's slope to
// past the tip of Gardens Point, with South Bank and Kangaroo Point across the river. Model cells are 5 m,
// so the grid is 400 × 420.
import proj4 from "proj4";

proj4.defs("EPSG:7856", "+proj=utm +zone=56 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");

// CBD_DX builds a trial tile at other whole-metre cell sizes (tools/cbd/build.mjs with CBD_OUT); the site uses 5 m.
export const AREA = { E0: 501570, N0: 6960210, W: 2000, H: 2100, DX: +(process.env.CBD_DX || 5) };
if (!Number.isInteger(AREA.DX) || AREA.W % AREA.DX || AREA.H % AREA.DX) throw new Error("CBD_DX must be a whole number of metres that divides 2000 and 2100");
export const NX = AREA.W / AREA.DX, NY = AREA.H / AREA.DX;

const fwd = proj4("EPSG:4326", "EPSG:7856");
// Longitude/latitude (WGS84, which matches GDA2020 to a few centimetres here) to local metres:
// x east from the tile's west edge, y south from its north edge (the grid's row order).
export function toLocal(lon, lat) {
  const [e, n] = fwd.forward([lon, lat]);
  return [e - AREA.E0, AREA.N0 + AREA.H - n];
}
export function bboxLonLat(pad = 0) {
  const inv = p => fwd.inverse(p);
  const a = inv([AREA.E0 - pad, AREA.N0 - pad]), b = inv([AREA.E0 + AREA.W + pad, AREA.N0 + AREA.H + pad]);
  return { west: a[0], south: a[1], east: b[0], north: b[1] };
}

// The backdrop beyond the tile (tools/cbd/backdrop.mjs, drawn at eye level by src/world/backdrop.js): a square 24 km
// across centred on the tile, out to Mt Coot-tha in the west (about 6.5 km), drawn only outside the tile.
export const BACK = { HALF: 12000, CE: AREA.E0 + AREA.W / 2, CN: AREA.N0 + AREA.H / 2 };
BACK.E0 = BACK.CE - BACK.HALF; BACK.N0 = BACK.CN - BACK.HALF;
// The backdrop's box in degrees, with `pad` metres to spare.
export function backLonLat(pad = 0) {
  const a = fwd.inverse([BACK.E0 - pad, BACK.N0 - pad]), b = fwd.inverse([BACK.E0 + 2 * BACK.HALF + pad, BACK.N0 + 2 * BACK.HALF + pad]);
  return { west: a[0], south: a[1], east: b[0], north: b[1] };
}
