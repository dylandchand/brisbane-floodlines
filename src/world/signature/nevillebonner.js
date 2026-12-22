// The Neville Bonner Bridge (2024; Grimshaw and WSP, built by Fitzgerald), drawn over the deck bridges.js lays along
// its OpenStreetMap line. Published (Wikipedia; Queen's Wharf Brisbane; ArchitectureAu, 2017): 320 m long, two
// spans, the longest 145 m, one pier in the river; a single mast 75 m above the river; two arches, 60 m each, rising
// 30 m above the river, tied back to a piled abutment at South Bank, the walkway hung from them; "continuous shading"
// (fully shaded); an observation deck at the centre of the bridge. Not published, so a guess: where along the line the
// pier stands (145 m from the South Bank abutment), the mast's shape (a tapered white spike), the number and fan of
// the stays, the arches as two white ribs one after the other along the downstream edge over the South Bank span,
// the canopy as a shallow white vault on posts, the observation deck's shape and size (a lozenge round the mast), its rail and
// every colour. Scenery: the flood model never sees it.
import { C, HAT, member, slab, tris, pier, along } from "../bridgekit.js";
import { feet } from "./piers.js";

// PATH and WALL: the colours bridges.js gives a footbridge's deck and its parapets.
const WHITE = C("#ebe9e3"), STAY = C("#a4abb0"), CANOPY = C("#e4e1d8");
const CONCRETE = C("#b3ad9f"), DECK = C("#a59e8e"), PATH = C("#a59e8e"), WALL = C("#bdb7aa"), GLASS = C("#a9c3cc");

export const match = names => names.has("Neville Bonner Bridge");

export function build({ segs, ox, oz, groundY }) {
  const parts = [], clear = [], roofs = [];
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

  // The observation deck at the centre: a lozenge round the mast, 10 m across and 34 m along. You can walk out onto it:
  // the walkway's parapets are open beside the mast, and a rail runs round the outside from where the lozenge leaves the
  // walkway to where it meets it again. `edge`: half its width u metres along from the mast.
  const LEN = 17, edge = u => { const c = Math.min(1, Math.abs(u) / LEN); return Math.sqrt(1 - c * c) * 9 * (0.55 + 0.45 * c * c); };
  const lz = [], floors = [], blocks = [], RING = 48;
  for (let a = 0; a < RING; a++) { const th = a / RING * Math.PI * 2, u = Math.cos(th) * LEN, p = W(at(pierS + u), Math.sin(th) < 0 ? -1 : 1, edge(u), 0); lz.push([p[0], p[2]]); }
  // Its top 4 cm under the walkway, which runs through it: at one height the two showed through each other in patches.
  const lzY = P.Y - 0.04;
  parts.push(slab(lz, P.Y - 1.2, lzY, DECK));
  let uOut = LEN; while (uOut > 0 && edge(uOut) < P.h) uOut -= 0.05;          // where its edge comes out from under the walkway
  // The parapets are drawn between the walkway's points, 5 m apart: open those whose neighbours both lie on the lozenge.
  const inOpen = k => k > 0 && k < seg.N - 1 && Math.abs(seg.s[k - 1] - pierS) < uOut - 1.5 && Math.abs(seg.s[k + 1] - pierS) < uOut - 1.5;
  if (seg.wall) for (let k = 0; k < seg.N; k++) if (inOpen(k)) seg.wall[0][k] = seg.wall[1][k] = 0;
  const us = []; for (let i = 0; i <= 16; i++) us.push(-uOut + 2 * uOut * i / 16);
  for (const sg of [1, -1]) {
    // The floor either side of the walkway, level with it: drawn, and handed to the walker in strips.
    const inner = us.map(u => W(at(pierS + u), sg, P.h, P.Y)), outer = us.map(u => W(at(pierS + u), sg, Math.max(P.h, edge(u)), P.Y));
    parts.push(slab([...inner, ...outer.slice(1, -1).reverse()].map(p => [p[0], p[2]]), lzY, P.Y, PATH));
    for (let i = 0; i < 16; i++) {
      const D0 = at(pierS + us[i]), D1 = at(pierS + us[i + 1]);
      const q = [W(D0, sg, P.h - 0.1, 0), W(D1, sg, P.h - 0.1, 0), W(D1, sg, edge(us[i + 1]) + 0.15, 0), W(D0, sg, edge(us[i]) + 0.15, 0)];
      floors.push({ x: q.map(p => p[0]), z: q.map(p => p[2]), y: [P.Y, P.Y, P.Y, P.Y], under: 1.2 });
    }
    // Where the parapet stops and starts again, a post closes its end.
    const ks = []; for (let k = 0; k < seg.N; k++) if (inOpen(k)) ks.push(k);
    if (ks.length) for (const [k, t] of [[ks[0] - 1, -1], [ks[ks.length - 1] + 1, 1]]) {
      const c = [[0, -0.12], [0.24, -0.12], [0.24, 0.12], [0, 0.12]].map(([u, v]) => W(at(seg.s[k] + t * (u - 0.02)), sg, P.h + v, 0));
      parts.push(slab(c.map(p => [p[0], p[2]]), P.Y, P.Y + 0.95, WALL));
    }
    // The rail: glass between steel posts, with a handrail.
    const glass = [];
    for (let i = 0; i < 16; i++) {
      const [x0, , z0] = outer[i], [x1, , z1] = outer[i + 1], y0 = P.Y + 0.08, y1 = P.Y + 1;
      glass.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z0);
      parts.push(member([x0, P.Y + 1.08, z0], [x1, P.Y + 1.08, z1], 0.035, 0.035, STAY, 5));
    }
    for (const [x, , z] of outer) parts.push(member([x, P.Y, z], [x, P.Y + 1.08, z], 0.03, 0.03, STAY, 4));
    parts.push(tris(glass, GLASS));
  }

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

  // The first arch comes up through the lozenge's downstream edge, too steeply sloped to be found as a post (markPosts).
  { const q = [[12.1, P.h + 0.1], [16, P.h + 0.1], [16, P.h + 2.2], [12.1, P.h + 2.2]].map(([u, v]) => W(at(pierS + u), -1, v, 0));
    blocks.push({ x: q.map(p => p[0]), z: q.map(p => p[2]), y: q.map(() => P.Y + 2.2), under: 3.4 }); }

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
    const r = ring(D), mid = W(D, 1, 0, D.Y + 3.4); roofs.push([mid[0], mid[2], D.h + 0.9, mid[1]]);
    if (prev) for (let i = 0; i < r.length - 1; i++) pos.push(...prev[i], ...r[i], ...r[i + 1], ...prev[i], ...r[i + 1], ...prev[i + 1]);
    prev = r;
    if (Math.round(q - c0) % 9 === 0) for (const sg of [1, -1]) parts.push(member(W(D, sg, D.h + 0.45, D.Y), W(D, sg, D.h + 0.6, D.Y + 3.4), 0.09, 0.09, WHITE, 6));
  }
  if (pos.length) parts.push(tris(pos, CANOPY));
  return { parts, clear, floors, blocks, roofs };
}
