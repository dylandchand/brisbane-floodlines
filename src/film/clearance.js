// Film mode: how far a camera stands from the city (film/film.js uses it to check every drone flight and orbit
// before it renders). A height field at 2.5 m of the tallest thing at each spot: the ground, each building to its
// drawn roof (tiers included, as walk mode's aim does), the photo survey's tree crowns to their measured height,
// street lamps, signals and sign posts;
// plus the bridges, as their drawn decks and, for the named river bridges, the structures over them (trusses,
// masts, arches) as a corridor up to a top. A camera point is clear when it stands `up` metres over everything
// within `side` metres of it, or under a deck with room to spare. Film mode only: the site never loads this.
import { S } from "../sim/solver.js";
import { groundAt } from "../world/layout.js";
import { city, topAt } from "../world/city.js";
import { deckOver, bridgeSegs } from "../world/bridges.js";
import { lamps } from "../world/props.js";

const CELL = 2.5;
const CROWN = 1.6;                                 // drawn crowns spread past the photo's radius (trees.js: up to twice it)
function inRing(r, x, y) {                          // a flat ring [x0, y0, x1, y1, ...]
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function edgeDist(r, x, y) {
  let d = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j], ay = r[j + 1], bx = r[i] - ax, by = r[i + 1] - ay, l = bx * bx + by * by || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / l));
    d = Math.min(d, Math.hypot(x - ax - bx * t, y - ay - by * t));
  }
  return d;
}
let F = null;   // { nx, nz, x0, z0, top, ttop, tbot }: buildings and ground; tree crowns' tops and bottoms

// The named bridges' structures above their decks, m AHD over the whole corridor (published heights, rounded up):
// the Story Bridge's trusses (74 m), the Kangaroo Point Bridge's mast (95 m over the water), the Neville Bonner
// Bridge's mast (75 m), Kurilpa's masts and spars, Goodwill's arch (28 m), Riparian Plaza's spire is a building.
const TALL = [[/story bridge/i, 80, 14], [/kangaroo point/i, 100, 12], [/neville bonner/i, 80, 10], [/kurilpa/i, 55, 12], [/goodwill/i, 32, 8]];

function build() {
  const half = { x: S.NX * S.DX / 2, z: S.NY * S.DX / 2 };
  const nx = Math.ceil(2 * half.x / CELL), nz = Math.ceil(2 * half.z / CELL);
  const top = new Float32Array(nx * nz), ttop = new Float32Array(nx * nz).fill(-Infinity), tbot = new Float32Array(nx * nz).fill(Infinity);
  const x0 = -half.x, z0 = -half.z;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) top[j * nx + i] = groundAt(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL);
  const stamp = (x, z, r, h, crown = null) => {
    r = Math.max(r, CELL * 0.75);                  // a thin thing still fills the cell it stands in
    const i0 = Math.max(0, Math.floor((x - r - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((x + r - x0) / CELL));
    const j0 = Math.max(0, Math.floor((z - r - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((z + r - z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = x0 + (i + 0.5) * CELL, cz = z0 + (j + 0.5) * CELL;
      if ((cx - x) ** 2 + (cz - z) ** 2 > r * r) continue;
      const c = j * nx + i;
      if (crown) { ttop[c] = Math.max(ttop[c], h); tbot[c] = Math.min(tbot[c], crown); }
      else top[c] = Math.max(top[c], h);
    }
  };
  // Buildings: each model cell of an outline, to its drawn roof (5 m cells, so a cell stamps a 3.6 m disc 2×2).
  const bs = city.data?.buildings;
  for (const hs of S.houses) {
    const b = bs && hs.b != null ? bs[hs.b] : null;
    for (const c of hs.cells) {
      const lx = (c % S.NX + 0.5) * S.DX, ly = (((c / S.NX) | 0) + 0.5) * S.DX;
      const h = b ? b.base + topAt(hs.b, lx, ly) : groundAt(lx - half.x, ly - half.z) + 6;
      stamp(lx - half.x, ly - half.z, S.DX * 0.72, h);
    }
  }
  // Buildings again, from their drawn outlines (the model's 5 m cells miss up to a few metres of wall): every cell
  // whose middle lies inside an outline or within a cell's half diagonal of its wall, to the drawn roof there.
  const meta = city.data?.meta;
  if (meta && bs) bs.forEach((b, k) => {
    if (!b?.rings?.length) return;
    const ring = b.rings[0];
    let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity;
    for (let q = 0; q < ring.length; q += 2) { lx0 = Math.min(lx0, ring[q]); lx1 = Math.max(lx1, ring[q]); ly0 = Math.min(ly0, ring[q + 1]); ly1 = Math.max(ly1, ring[q + 1]); }
    const near = CELL * 0.71;
    const i0 = Math.max(0, Math.floor((lx0 - near - meta.width / 2 - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((lx1 + near - meta.width / 2 - x0) / CELL));
    const j0 = Math.max(0, Math.floor((ly0 - near - meta.height / 2 - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((ly1 + near - meta.height / 2 - z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const lx = x0 + (i + 0.5) * CELL + meta.width / 2, ly = z0 + (j + 0.5) * CELL + meta.height / 2;
      if (!inRing(ring, lx, ly) && edgeDist(ring, lx, ly) > near) continue;
      const h = b.base + (topAt(k, lx, ly) || b.h || 0);
      const c = j * nx + i;
      if (h > top[c]) top[c] = h;
    }
  });
  // Trees: the survey's crowns, to their measured height (or the old rule). The drawn crown sits over the trunk and
  // spreads toward where the photo saw it (props.js, trees.js), so the crown is stamped at both, CROWN times wider.
  const trees = city.data?.survey?.trees || [];
  if (meta) for (const [x, y, rad, , , , th, tx, ty] of trees) {
    const wx = x - meta.width / 2, wz = y - meta.height / 2, H = Math.min(45, th ?? Math.min(24, Math.max(4.5, 2.2 * rad + 2.5)));
    const ux = (tx ?? x) - meta.width / 2, uz = (ty ?? y) - meta.height / 2;
    const g = groundAt(ux, uz), low = g + Math.max(2.5, H - 1.9 * rad);
    stamp(wx, wz, rad * CROWN + 0.5, g + H + 1, low);   // the crown, from its lowest leaves up
    stamp(ux, uz, rad * CROWN + 0.5, g + H + 1, low);
    stamp(ux, uz, 0.6, low);                          // the trunk
  }
  // Awnings over the footpaths: overhangs, like crowns (a camera may pass under one, not through it).
  if (meta) for (const [h, ax, ay, bx, by, onx, ony, depth] of city.data?.footpath?.awnings || []) {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 2));
    for (let k = 0; k <= n; k++) for (let d = 0.5; d <= depth; d += 1.5) {
      const lx = ax + (bx - ax) * k / n + onx * d, ly = ay + (by - ay) * k / n + ony * d;
      const wx = lx - meta.width / 2, wz = ly - meta.height / 2, g = groundAt(wx, wz);
      stamp(wx, wz, 1, g + h + 0.6, g + h - 0.3);
    }
  }
  // The malls' and squares' furniture: kiosks, light poles, planters, café umbrellas, artworks, the stage.
  if (meta) for (const [kind, x, y, , , a, b] of city.data?.footpath?.plaza || []) {
    const wx = x - meta.width / 2, wz = y - meta.height / 2, g = groundAt(wx, wz);
    const [r, h] = kind === 1 ? [Math.max(a, b) / 2 + 0.5, 3.6] : kind === 2 ? [0.4, a || 7.5] : kind === 3 ? [a / 2 + 0.3, 2.6]
      : kind === 4 ? [1.6, 2.7] : kind === 5 ? [a / 2 + 0.5, 4] : kind === 8 ? [Math.max(a, b) / 2, 6] : [0.5, 1.5];
    stamp(wx, wz, r, g + h);
  }
  // Poles in the street: lamps (to their heads), traffic signals, street name blades, parking and road signs, bus stops.
  // A pole is thin, but stamped a cell wide (a camera passing within a metre or two of one fills the frame with it).
  const pole = (wx, wz, h) => stamp(wx, wz, CELL * 0.75, groundAt(wx, wz) + h);
  for (const [x, y, z] of lamps) stamp(x, z, CELL * 0.75, y + 0.6);
  const fp = city.data?.footpath;
  if (fp && meta) {
    const L = (arr, h) => { for (const e of arr || []) pole(e[0] - meta.width / 2, e[1] - meta.height / 2, h); };
    L(fp.signals, 6.5); L(fp.names, 3.6); L(fp.psigns, 3.2); L(fp.rsigns, 3.2); L(fp.stops, 3);
  }
  // The named bridges' structures: a corridor along each drawn chain whose names match, up to its top.
  if (meta) for (const g of bridgeSegs) for (const [re, topH, w] of TALL) if (re.test(g.names)) {   // ends in local metres
    const ax = g.a[0] - meta.width / 2, az = g.a[1] - meta.height / 2, bx = g.b[0] - meta.width / 2, bz = g.b[1] - meta.height / 2;
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / CELL);
    for (let k = 0; k <= n; k++) stamp(ax + (bx - ax) * k / n, az + (bz - az) * k / n, w, topH);
  }
  F = { nx, nz, x0, z0, top, ttop, tbot };
}

// How clear (x, y, z) stands of everything within `side` m: over the buildings and ground by `up`, and over or
// under each tree crown (under its lowest leaves by half a metre).
function clearOf(x, y, z, side, up) {
  const { nx, nz, x0, z0, top, ttop, tbot } = F, floor = Math.max(groundAt(x, z), S.stage || 0);
  const i0 = Math.max(0, Math.floor((x - side - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((x + side - x0) / CELL));
  const j0 = Math.max(0, Math.floor((z - side - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((z + side - z0) / CELL));
  let c = y - floor - Math.min(up, 0.8);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const cx = x0 + (i + 0.5) * CELL, cz = z0 + (j + 0.5) * CELL;
    if ((cx - x) ** 2 + (cz - z) ** 2 > side * side) continue;
    const k = j * nx + i;
    c = Math.min(c, y - Math.max(top[k], S.stage || 0) - up);
    if (ttop[k] > -Infinity) c = Math.min(c, Math.max(y - ttop[k] - up, tbot[k] - 0.5 - y));
  }
  return c;
}

// How clear a camera point is (m; negative: inside or too close). Low over the street (under 10 m up) it only has
// to keep off walls and out of crowns (1.5 m, 0.5 m); higher it keeps `side` m away and `up` m over (6 m, 4 m).
// Under a deck counts as clear when the camera stands `up` under its underside and over whatever is below.
export function clearance(p, side, up) {
  if (!F) build();
  const above = p.y - Math.max(groundAt(p.x, p.z), S.stage || 0), low = Math.min(1, Math.max(0, (above - 4) / 6));
  side ??= 1.5 + 4.5 * low; up ??= 0.5 + 3.5 * low;
  let c = clearOf(p.x, p.y, p.z, side, up);
  const deck = deckOver(p.x, p.z);
  if (Number.isFinite(deck)) {
    const below = Math.max(groundAt(p.x, p.z), S.stage || 0);
    const under = Math.min(deck - p.y, p.y - below) - Math.min(up, 1.5);   // flying under it
    const over = p.y - (deck + 2.5) - up;                                    // over its deck, parapets and traffic
    c = Math.min(c, Math.max(under, over));
  }
  return c;
}
export function resetClearance() { F = null; }
