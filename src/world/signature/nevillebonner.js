// The Neville Bonner Bridge (2024; Grimshaw and WSP, built by Fitzgerald), drawn over the deck bridges.js lays along
// its OpenStreetMap line. Published (Wikipedia; Queen's Wharf Brisbane; ArchitectureAu, 2017): 320 m long, two
// spans, the longest 145 m, one pier in the river; a single mast 75 m above the river; two arches, 60 m each, rising
// 30 m above the river, tied back to a piled abutment at South Bank, the walkway hung from them; "continuous shading"
// (fully shaded); an observation deck at the centre of the bridge. Not published, so a guess: where along the line the
// pier stands (145 m from the South Bank abutment), the mast's shape (a tapered white spike), the number and fan of
// the stays, the arches as two white ribs one after the other along the downstream edge over the South Bank span,
// the canopy as a shallow white vault on posts, the observation deck's shape (a lozenge round the mast) and every
// colour. Scenery: the flood model never sees it.
import { C, HAT, member, slab, tris, pier, along } from "../bridgekit.js";
import { feet } from "./piers.js";

const WHITE = C("#ebe9e3"), STAY = C("#a4abb0"), CANOPY = C("#e4e1d8");
const CONCRETE = C("#b3ad9f"), DECK = C("#a59e8e"), GLASS = C("#a9c3cc");

export const match = names => names.has("Neville Bonner Bridge");

export function build({ segs, ox, oz, groundY }) {
  const parts = [], clear = [];
  const foot = feet("neville bonner");
  const seg = segs.find(g => g.wet.includes(true));
  if (!seg) return { parts, clear };
  const { at, side: W, len, river } = along(seg, ox, oz);
  // The chain runs from Queen's Wharf: the South Bank abutment is just past the river's far bank.
  const sbEnd = river[1] + 8, qwEnd = river[0] - 5;
  const pierS = sbEnd - 145, P = at(pierS);
  clear.push([P.x, P.y, 200]);                              // no generic piers over the river: one pier, drawn here

  // The pier: an oval concrete column from the bed to under the deck.
  parts.push(pier(P, groundY(P.x, P.y), P.Y - 1.4, 11, 4.4, CONCRETE)); foot(P.wx, P.wz, P.dx, P.dy, 11, 4.4, 20);

  // The observation deck at the centre: a lozenge round the mast, 18 m across and 34 m along, with a glass rail.
  const lz = [];
  for (let a = 0; a < 24; a++) {
    const th = a / 24 * Math.PI * 2, u = Math.cos(th) * 17, v = Math.sin(th) * 9 * (0.55 + 0.45 * Math.cos(th) ** 2);
    lz.push([P.wx + P.dx * u - P.dy * v, P.wz + P.dy * u + P.dx * v]);
  }
  parts.push(slab(lz, P.Y - 1.2, P.Y, DECK));
  const rail = [], vs = [];
  for (let a = 0; a < 24; a++) { const th = a / 24 * Math.PI * 2; vs.push(Math.sin(th) * 9 * (0.55 + 0.45 * Math.cos(th) ** 2)); }
  for (let a = 0; a < lz.length; a++) {
    // Open where the walkway runs through (its ends): the rail only goes round the part that widens past it.
    if (Math.abs(vs[a]) < P.h + 0.6 || Math.abs(vs[(a + 1) % lz.length]) < P.h + 0.6) continue;
    const [x0, z0] = lz[a], [x1, z1] = lz[(a + 1) % lz.length], y0 = P.Y, y1 = P.Y + 1.1;
    rail.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z0);
  }
  parts.push(tris(rail, GLASS));

  // The mast: 75 m above the river, a tapered spike from the pier through the deck.
  const top = HAT + 75 + P.lift;
  parts.push(member([P.wx, P.Y - 1.4, P.wz], [P.wx, top, P.wz], 1.6, 0.25, WHITE, 12));

  // Stays: a fan from the upper mast to both edges of the Queen's Wharf span, and a few to the far side.
  const span = pierS - qwEnd;
  for (let i = 0; i < 9; i++) {
    const D = at(pierS - 22 - i * (span - 40) / 8), hy = top - 4 - i * 3.2;
    for (const sg of [1, -1]) parts.push(member([P.wx, hy, P.wz], W(D, sg, D.h + 0.3, D.Y + 0.2), 0.07, 0.07, STAY, 4));
  }
  for (let i = 0; i < 4; i++) {
    const D = at(pierS + 20 + i * 7), hy = top - 6 - i * 3;
    for (const sg of [1, -1]) parts.push(member([P.wx, hy, P.wz], W(D, sg, D.h + 0.3, D.Y + 0.2), 0.08, 0.08, STAY, 4));
  }

  // The arches: two ribs one after the other over the South Bank span, along the downstream edge (right of the line
  // from Queen's Wharf), leaning in over the walkway, 30 m above the river at the crown; the walkway hangs from them.
  const sideA = -1, crown = HAT + 30;
  const a0 = pierS + 12, a1 = sbEnd - 3, Lr = (a1 - a0 - 4) / 2;
  for (const start of [a0, a0 + Lr + 4]) {
    const pts = [];
    for (let i = 0; i <= 20; i++) {
      const u = i / 20, D = at(start + u * Lr), rise = Math.sin(Math.PI * u);
      const yy = D.Y - 1 + (crown + D.lift - D.Y + 1) * rise, off = D.h + 1.2 - 2.2 * rise;
      pts.push({ p: W(D, sideA, off, yy), D });
    }
    for (let i = 0; i < 20; i++) parts.push(member(pts[i].p, pts[i + 1].p, 0.55, 0.55, WHITE, 8));
    for (let i = 2; i <= 18; i += 2) {
      const { p, D } = pts[i];
      for (const sg of [1, -1]) parts.push(member(p, W(D, sg, D.h + 0.2, D.Y + 0.2), 0.05, 0.05, STAY, 4));
    }
  }

  // The shade canopy: a shallow vault 3.4 m over the walkway at the eaves, 4.6 m at the crown, on paired posts every
  // 9 m, from the Queen's Wharf landing to the South Bank abutment, open round the mast.
  const c0 = 2, c1 = Math.min(len - 2, sbEnd + 12), pos = [];
  const ring = D => { const r = []; for (let i = 0; i <= 6; i++) { const u = i / 3 - 1;
    r.push(W(D, 1, u * (D.h + 0.6), D.Y + 3.4 + 1.2 * (1 - u * u))); } return r; };
  let prev = null;
  for (let q = c0; q <= c1 + 1e-6; q += 3) {
    const D = at(q);
    if (Math.abs(q - pierS) < 12) { prev = null; continue; }
    const r = ring(D);
    if (prev) for (let i = 0; i < r.length - 1; i++) pos.push(...prev[i], ...r[i], ...r[i + 1], ...prev[i], ...r[i + 1], ...prev[i + 1]);
    prev = r;
    if (Math.round(q - c0) % 9 === 0) for (const sg of [1, -1]) parts.push(member(W(D, sg, D.h + 0.45, D.Y), W(D, sg, D.h + 0.6, D.Y + 3.4), 0.09, 0.09, WHITE, 6));
  }
  if (pos.length) parts.push(tris(pos, CANOPY));
  return { parts, clear };
}
