// Is a point inside a building as it is drawn, and how deep? The model's 5 m cells answer that roughly (kindAt), so a lamp post, a bin or a
// bus stop could stand a metre inside a wall: here by the outlines themselves (buildings.json), in 32 m squares. Parts that start over
// head height and outlines left out don't count, and open roofs are asked about by themselves (underRoof).
import { inFlat } from "./shopwalls.js";

export const edgeOf = (x, y, r) => {                    // m from a point to a ring's nearest edge
  let best = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ex = r[i] - r[j], ey = r[i + 1] - r[j + 1], t = Math.max(0, Math.min(1, ((x - r[j]) * ex + (y - r[j + 1]) * ey) / (ex * ex + ey * ey || 1e-9)));
    best = Math.min(best, Math.hypot(x - r[j] - ex * t, y - r[j + 1] - ey * t));
  }
  return best;
};
let of = null, squares = null, roofs = null;
const key = (i, j) => i * 4096 + j;
function sort(bs) {
  of = bs; squares = new Map(); roofs = bs.filter(b => b.open && !b.hidden);
  for (const b of bs) {
    if (b.hidden || b.open || (b.mh || 0) > 2) continue;
    b.rings.forEach((r, n) => {
      if (n >= (b.n || 1)) return;
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
      for (let i = x0 >> 5; i <= x1 >> 5; i++) for (let j = y0 >> 5; j <= y1 >> 5; j++) { const k = key(i, j); if (!squares.has(k)) squares.set(k, []); squares.get(k).push([r, b.rings.slice(b.n || 1), x0, y0, x1, y1]); }
    });
  }
}
// lx, ly in local metres; `deep`: how far in it has to be. A courtyard is outdoors.
export function indoors(bs, lx, ly, deep = 0.4) {
  if (of !== bs) sort(bs);
  for (const [r, holes, x0, y0, x1, y1] of squares.get(key(lx >> 5, ly >> 5)) || [])
    if (lx >= x0 && lx <= x1 && ly >= y0 && ly <= y1 && inFlat(lx, ly, r) && !holes.some(h => inFlat(lx, ly, h)) && edgeOf(lx, ly, r) > deep) return true;
  return false;
}
// How high the lowest open roof over a point is (metres over its own base), or Infinity: a lamp taller than that would go through it.
export function underRoof(bs, lx, ly) {
  if (of !== bs) sort(bs);
  return roofs.reduce((h, b) => (b.h < h && b.rings.slice(0, b.n || 1).some(r => inFlat(lx, ly, r)) ? b.h : h), Infinity);
}
