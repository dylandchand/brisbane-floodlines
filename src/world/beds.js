// Planted beds along some lawn edges, by rule (not surveyed): which BED.cell-metre squares of the map have one and
// how wide it is, as an integer hash of the square. Used the same way by grounddetail.js (the mulch, worked out in
// the shader with u32 arithmetic from HK), lawnedge.js (the shrubs) and tools/cbd/footpath.mjs (benches kept out of
// them). Pure: no three.js. Coordinates are world metres (local minus half the tile).
export const BED = { cell: 9, share: 0.24, near: 90, far: 105, off: 4096 };
// None within r of (x, z), the Bamboo Grove (bamboo.js), whose path runs between fallen leaves.
export const NOBED = { x: 394.5, z: 381, r: 42 };
export const HK = [83492791, 166985582];
export function uhash(i, j, k) {
  let x = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ HK[k];
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
// The bed's width at world (x, z), or 0 where that square has none.
export function bedAt(x, z) {
  const i = Math.floor(x / BED.cell) + BED.off, j = Math.floor(z / BED.cell) + BED.off;
  if ((x - NOBED.x) ** 2 + (z - NOBED.z) ** 2 < NOBED.r ** 2) return 0;
  return uhash(i, j, 0) < BED.share ? 0.8 + 0.6 * uhash(i, j, 1) : 0;
}
