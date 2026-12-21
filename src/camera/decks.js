// Standing on bridges, viaducts, ramps, boardwalks and stairs in walk mode. bridges.js lists every walking surface it
// draws (`walkDeck`): strips along each deck's centreline, a 5 m step at a time (the roadway, the footpaths a kerb's
// height up, the parapet on each side), and level-or-sloping quads (the road paved between decks, retaining-wall tops
// in the Turbot Street junction). This reads them; no three.js, like solids.js.
//
// What you stand on: the ground (kerb.js standAt) and every deck top at the point, and of those the highest no more
// than STEP above your feet. So walking up to a deck that meets the street you step onto it and follow it up the
// ramp; under a deck its top is far above your feet and it is ignored; on it, the ground below is lower and the deck
// is the highest you can reach. Rail decks aren't stood on (you don't walk along a railway).
// What stops you: on a deck, its parapets (at your level), and an edge where the surface beyond drops more than DROP
// (walk.js keeps you from stepping off); and anything whose top is more than a step above your feet and whose
// underside is below your head: a parapet beside you, a low ramp's side from the ground, a retaining wall.
import { walkDeck } from "../world/bridges.js";
import { standAt } from "../world/kerb.js";

export const STEP = 0.45, DROP = 0.6, HEAD = 1.9;
const B = 10;
const key = (i, j) => i * 65536 + j;

// Where a strip covers (x, z): { y, d, t } (the top there, the offset left of the centreline, the share along), or
// null. Per-vertex normals, as bridges.js's ribbon draws the edges.
function inStrip(p, x, z, pad = 0) {
  const ex = p.c1x - p.c0x, ez = p.c1z - p.c0z, L2 = ex * ex + ez * ez || 1e-9;
  const t = ((x - p.c0x) * ex + (z - p.c0z) * ez) / L2;
  if (t < -0.02 || t > 1.02) return null;
  const u = Math.max(0, Math.min(1, t));
  let nx = p.n0x + (p.n1x - p.n0x) * u, nz = p.n0z + (p.n1z - p.n0z) * u;
  const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
  const cx = p.c0x + ex * u, cz = p.c0z + ez * u, d = (x - cx) * nx + (z - cz) * nz;
  const oL = p.oL0 + (p.oL1 - p.oL0) * u, oR = p.oR0 + (p.oR1 - p.oR0) * u;
  if (d > oL + pad || d < -oR - pad) return null;
  let y = p.y0 + (p.y1 - p.y0) * u;
  if (d > p.hL0 + (p.hL1 - p.hL0) * u + 0.05) y += p.kL; else if (d < -(p.hR0 + (p.hR1 - p.hR0) * u) - 0.05) y += p.kR;
  return { y, d, u, nx, nz, oL, oR };
}
// A quad (four corners, a height at each): the height inside, from its two triangles, or null.
function inQuad(q, x, z) {
  for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) {
    const x0 = q.x[a], z0 = q.z[a], x1 = q.x[b], z1 = q.z[b], x2 = q.x[c], z2 = q.z[c];
    const den = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2); if (Math.abs(den) < 1e-9) continue;
    const l0 = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / den, l1 = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / den, l2 = 1 - l0 - l1;
    if (l0 >= -1e-3 && l1 >= -1e-3 && l2 >= -1e-3) return q.y[a] * l0 + q.y[b] * l1 + q.y[c] * l2;
  }
  return null;
}

function each(x, z, r, f) {
  const g = walkDeck.grid; if (!g) return;
  for (let i = Math.floor((x - r) / B); i <= Math.floor((x + r) / B); i++)
    for (let j = Math.floor((z - r) / B); j <= Math.floor((z + r) / B); j++) {
      const b = g.get(key(i, j)); if (b) for (const o of b) f(o);
    }
}

// Every deck top at a point that can be stood on, highest first: [{ y, name }].
export function deckTopsAt(x, z) {
  const out = [];
  each(x, z, 0, o => {
    if (!o.stand) return;
    const y = o.q ? inQuad(o, x, z) : inStrip(o, x, z)?.y;
    if (y != null && !out.some(v => Math.abs(v.y - y) < 0.05)) out.push({ y, name: o.name });
  });
  return out.sort((a, b) => b.y - a.y);
}

// What you stand on at (x, z) with your feet at `feet`: { y, deck } (deck: the name, or "" for an unnamed deck; null
// on the ground).
const res = { y: 0, deck: null };
export function surfaceAt(x, z, feet) {
  res.y = standAt(x, z); res.deck = null;
  each(x, z, 0, o => {
    if (!o.stand) return;
    const y = o.q ? inQuad(o, x, z) : inStrip(o, x, z)?.y;
    if (y != null && y <= feet + STEP && y > res.y) { res.y = y; res.deck = o.name || ""; }
  });
  return res;
}

// Out of a circle p ({ x, z }, radius r) with feet at `feet`: whatever deck stands between a step above your feet and
// your head (the parapets at your level, listed as thin quads along each deck's edge, a low ramp's side, a retaining
// wall's face).
export function pushOffDecks(p, r, feet) {
  if (!walkDeck.grid) return 0;
  let hits = 0;
  each(p.x, p.z, r + 1, o => {
    // A deck too low to walk under and too high to step onto, from the ground or a deck below it.
    if (o.q) {
      const y = inQuad(o, p.x, p.z);
      if (y == null || y - o.under >= feet + HEAD || y <= feet + STEP) return;
      // Out across the nearest edge.
      let best = Infinity, bx = 0, bz = 0;
      for (let a = 0, b = 3; a < 4; b = a++) {
        const ax = o.x[b], az = o.z[b], ex = o.x[a] - ax, ez = o.z[a] - az, L2 = ex * ex + ez * ez || 1e-9;
        const t = Math.max(0, Math.min(1, ((p.x - ax) * ex + (p.z - az) * ez) / L2)), qx = ax + ex * t, qz = az + ez * t;
        const d = Math.hypot(p.x - qx, p.z - qz); if (d < best) { best = d; bx = qx; bz = qz; }
      }
      const ux = bx - p.x, uz = bz - p.z, l = Math.hypot(ux, uz) || 1;
      p.x = bx + ux / l * r; p.z = bz + uz / l * r; hits++;
      return;
    }
    const s = inStrip(o, p.x, p.z, r);
    if (!s || s.y - o.under >= feet + HEAD || s.y <= feet + STEP) return;
    // Out sideways, across the nearer long edge (along the deck would only push into the next piece).
    const toL = s.oL + r - s.d, toR = s.d + s.oR + r;
    const m = toL < toR ? toL : -toR;
    p.x += s.nx * m; p.z += s.nz * m; hits++;
  });
  return hits;
}

// For console checks.
export const decksState = () => ({ pieces: walkDeck.pieces?.length || 0, buckets: walkDeck.grid?.size || 0 });
