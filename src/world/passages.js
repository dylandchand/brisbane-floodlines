// Streets that pass under a building. The map draws the building's whole outline, and the city draws that to the ground, so the
// street ran into a wall. Each is listed here by hand: the outline is cut along the passage, and the piece over the street becomes a
// building of its own that starts at `clear` metres. For the drawing and the walker only (city.js setCityData): the model's grid and
// its count of buildings keep the outline as mapped.
//   k: the building (index in buildings.json); whole: outlines round it that only stop the walker; from → to: the street's middle
//   line in local metres, where it goes in and comes out; side: how far left of that line (north here) the passage reaches, m (the rest
//   of the outline, to the other side, is over the street).
// Turbot Street under the building between Creek and Edward streets: the map's road and footpaths share points with the outline on
// both faces. The clearance is a guess (nothing open gives it); trucks use the street.
const PASSAGES = [{ k: 1336, whole: [1197], from: [906, 340.5], to: [922.3, 326.3], side: -8.6, clear: 5.7 }];
const REACH = 1.5;                                 // a raised piece is drawn this far below its `mh` (city.js `under`)

// The ring split along the passage's edge: [the part that stands, the part over the street], or null.
function split(ring, { from, to, side }) {
  const L = Math.hypot(to[0] - from[0], to[1] - from[1]), ux = (to[0] - from[0]) / L, uy = (to[1] - from[1]) / L;
  const p = []; for (let i = 0; i < ring.length; i += 2) { const dx = ring[i] - from[0], dy = ring[i + 1] - from[1]; p.push({ x: ring[i], y: ring[i + 1], s: dx * ux + dy * uy, t: dy * ux - dx * uy }); }
  const n = p.length, over = p.map(q => q.t > side + 0.05 && q.s > -1 && q.s < L + 1), a = over.findIndex((o, i) => o && !over[(i + n - 1) % n]);
  if (a < 0) return null;
  let b = a; while (over[(b + 1) % n]) b = (b + 1) % n;
  const cross = (q, r) => { const k = (side - q.t) / ((r.t - q.t) || 1e-6); return { x: q.x + (r.x - q.x) * k, y: q.y + (r.y - q.y) * k }; };
  const c0 = cross(p[(a + n - 1) % n], p[a]), c1 = cross(p[b], p[(b + 1) % n]), high = [c0], low = [c0, c1];
  for (let i = a; ; i = (i + 1) % n) { high.push(p[i]); if (i === b) break; }
  for (let i = (b + 1) % n; i !== a; i = (i + 1) % n) low.push(p[i]);
  const flat = r => r.filter((q, i) => { const w = r[(i + r.length - 1) % r.length]; return Math.hypot(q.x - w.x, q.y - w.y) > 0.05; }).flatMap(q => [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100]);
  return [flat(low), flat([...high, c1])];
}
export const inRing = (r, x, z) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
// The pieces over streets, world metres: { ring, x, z, r (a circle round it), y (the underside) }. Rain stops at them (cover.js) and no
// lamp post stands under one (props.js).
export let overhead = [];
export const underPassage = (x, z) => overhead.some(o => (x - o.x) ** 2 + (z - o.z) ** 2 < o.r * o.r && inRing(o.ring, x, z));
export function cutPassages(buildings, ox, oz) {
  const out = buildings.slice(); overhead = [];
  for (const P of PASSAGES) {
    const b = out[P.k], cut = b && split(b.rings[0], P);
    if (!cut) continue;
    out[P.k] = { ...b, rings: [cut[0], ...b.rings.slice(1)] };
    out.push({ ...b, rings: [cut[1]], part: 1, of: P.k, mh: P.clear + REACH, over: 1 });
    const ring = cut[1].map((v, i) => v - (i % 2 ? oz : ox)), n = ring.length / 2; let x = 0, z = 0;
    for (let i = 0; i < n; i++) { x += ring[2 * i] / n; z += ring[2 * i + 1] / n; }
    overhead.push({ ring, x, z, r: Math.max(...Array.from({ length: n }, (_, i) => Math.hypot(ring[2 * i] - x, ring[2 * i + 1] - z))), y: b.base + P.clear });
    for (const w of P.whole) { const c = out[w] && split(out[w].rings[0], P); if (c) out[w] = { ...out[w], rings: [c[0], ...out[w].rings.slice(1)] }; }
  }
  return out;
}
