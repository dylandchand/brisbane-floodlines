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

// The hand-drawn bridges (world/signature/*.js) stand masts, mast legs, canopy posts and lamp posts on their decks.
// bridges.js hands their geometry here once it is built (markPosts): every face that stands more or less upright
// (not a surface you walk on), is compact in plan and rises from below 1.8 m to over 2.2 m above a deck top under
// it marks the 0.3 m cells it crosses between 0.35 and 1.8 m, with that deck top. So does anything standing on a
// deck top from its surface to between 0.5 and 2.2 m above it, however long (glass rails round a platform, a barrier
// between a bus lane and the footpath, planters): you can't step over it. Walking on that deck you keep a body's
// radius from those cells (pushOffPosts).
const C = 0.3, ckey = (i, j) => (i + 16384) * 32768 + (j + 16384);
let posts = new Map();
export function* markPosts(geoms) {   // (a piece at a time: world/pace.js)
  posts = new Map();
  const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
  for (const g of geoms) { yield;
    const pos = g.getAttribute?.("position"); if (!pos) continue;
    const idx = g.getIndex?.(), n = idx ? idx.count : pos.count;
    const get = (v, k) => { const q = idx ? idx.getX(k) : k; v[0] = pos.getX(q); v[1] = pos.getY(q); v[2] = pos.getZ(q); };
    for (let t = 0; t + 2 < n; t += 3) {
      get(a, t); get(b, t + 1); get(c, t + 2);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-9 || Math.abs(ny) / nl > 0.6) continue;              // a surface, not something standing
      // Compact in plan (a post, a mast leg): only if it stands taller than you, as a low one is the end of a bench
      // or planter, counted with its long faces. Long faces (rails, barriers) count where they stand on a deck top.
      const px0 = Math.min(a[0], b[0], c[0]), px1 = Math.max(a[0], b[0], c[0]), pz0 = Math.min(a[2], b[2], c[2]), pz1 = Math.max(a[2], b[2], c[2]);
      const compact = Math.hypot(px1 - px0, pz1 - pz0) <= 2.5;
      const lo = Math.min(a[1], b[1], c[1]), hi = Math.max(a[1], b[1], c[1]);
      const span = Math.max(Math.hypot(ux, uz), Math.hypot(vx, vz), Math.hypot(c[0] - b[0], c[2] - b[2]), hi - lo);
      const m = Math.min(compact ? 40 : 400, Math.max(1, Math.ceil(span / 0.2)));
      // A long face can run over more than one deck (a rail along a ramp): its deck top is found where each point is.
      let top = null;
      if (!compact) {                                                    // cheap test first: near a deck top at its middle
        if (hi - lo > 4) continue;
        const cy = deckTopsAt((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3);
        if (!cy.some(o => o.y >= lo - 1.5 && o.y <= lo + 0.6)) continue;
      } else {
        top = deckTopsAt((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3).find(o => hi >= o.y + 2.2 && lo <= o.y + 1.8);
        if (!top) top = deckTopsAt((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3).find(o => lo <= o.y + 0.1 && lo >= o.y - 0.5 && hi >= o.y + 0.5 && hi <= o.y + 2.2);
        if (!top) continue;
      }
      for (let i = 0; i <= m; i++) for (let j = 0; i + j <= m; j++) {
        const u = i / m, v = j / m, y = a[1] + uy * u + vy * v;
        const x = a[0] + ux * u + vx * v, z = a[2] + uz * u + vz * v;
        let ty;
        if (compact) ty = top.y;
        else {                                                           // low and long: standing on the deck here
          // The face stands on this deck and no taller than 2.4 m over it (a girder coming down from a deck above
          // into the space over a lower one isn't a rail on it).
          const o = deckTopsAt(x, z).find(o => y >= o.y + 0.1 && y <= o.y + 1.8 && hi <= o.y + 2.4 && lo >= o.y - 1);
          if (!o) continue; ty = o.y;
        }
        if (y < ty + (compact ? 0.35 : 0.1) || y > ty + 1.8) continue;
        posts.set(ckey(Math.floor(x / C), Math.floor(z / C)), ty);
      }
    }
  }
  return posts.size;
}
// Out of every post cell within reach whose deck is the one at your feet.
export function pushOffPosts(p, r, feet) {
  if (!posts.size) return 0;
  let hits = 0;
  for (let pass = 0; pass < 2; pass++) {
    const i0 = Math.floor((p.x - r) / C), i1 = Math.floor((p.x + r) / C), j0 = Math.floor((p.z - r) / C), j1 = Math.floor((p.z + r) / C);
    let moved = false;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const top = posts.get(ckey(i, j)); if (top === undefined || Math.abs(top - feet) > 0.5) continue;
      // The nearest point of the cell's square, and out from it to r.
      const qx = Math.max(i * C, Math.min((i + 1) * C, p.x)), qz = Math.max(j * C, Math.min((j + 1) * C, p.z));
      let dx = p.x - qx, dz = p.z - qz, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      if (d < 1e-6) { dx = p.x - (i + 0.5) * C; dz = p.z - (j + 0.5) * C; d = Math.hypot(dx, dz) || 1; p.x = (i + 0.5) * C + dx / d * (r + C * 0.71); p.z = (j + 0.5) * C + dz / d * (r + C * 0.71); }
      else { p.x = qx + dx / d * r; p.z = qz + dz / d * r; }
      hits++; moved = true;
    }
    if (!moved) break;
  }
  return hits;
}

// For console checks.
export const decksState = () => ({ pieces: walkDeck.pieces?.length || 0, buckets: walkDeck.grid?.size || 0, posts: posts.size });
// The post cells within r of a point (world), as [x, z, deck top], for console checks.
export function postsNear(x, z, r) {
  const out = [];
  for (let i = Math.floor((x - r) / C); i <= Math.floor((x + r) / C); i++) for (let j = Math.floor((z - r) / C); j <= Math.floor((z + r) / C); j++) {
    const t = posts.get(ckey(i, j)); if (t !== undefined) out.push([+((i + 0.5) * C).toFixed(2), +((j + 0.5) * C).toFixed(2), +t.toFixed(2)]);
  }
  return out;
}
