// What keeps the rain off: the street awnings, the bridge decks over the ground and buildings over a street, round the viewer. One picture of
// it (coverWindow) rides in the fourth channel of the small light texture that follows the viewer (nightlight.js): the
// ground under cover stays dry, falling rain stops at the awning. The same cells answer for the splashes and drips
// (splash.js) and for people's umbrellas (people.js). Trees, umbrellas and bus shelters aren't in it. Drawn for the look; the model's own rain knows nothing of it.
import { groundAt } from "./layout.js";
import { deckDiscs, canopyDiscs } from "./bridges.js";
import { overhead, inRing } from "./passages.js";

// The awnings as built (footpath.js), a piece every 10 m or so, world metres: { x, z the middle of the wall line, ux, uz along
// it, nx, nz out over the footpath, len, depth, y the soffit, edge the bottom of the outer edge, hand (drawn with its building) }.
export let awnings = [];
export const setAwnings = list => { awnings = list; };

// Per cell: 0 open sky, else 128 + the clearance over the ground × 5 (to 25 m), so read smoothly the edge falls halfway.
// The riverbed counts as a ground at 0 m, or a footbridge's canopy would be out of reach.
const base = (x, z) => Math.max(0, groundAt(x, z));
let win = null, X0 = 0, Z0 = 0, N = 0, RES = 1;
export function coverWindow(x0, z0, n, res) {
  if (!win || win.length !== n * n) win = new Uint8Array(n * n);
  X0 = x0; Z0 = z0; N = n; RES = res; win.fill(0);
  const code = c => 128 + Math.min(127, Math.round(c * 5));
  const cells = (cx, cz, r, fn) => {
    const i0 = Math.max(0, Math.floor((cx - r - x0) / res)), i1 = Math.min(n - 1, Math.floor((cx + r - x0) / res));
    const j0 = Math.max(0, Math.floor((cz - r - z0) / res)), j1 = Math.min(n - 1, Math.floor((cz + r - z0) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * n + i, x0 + (i + 0.5) * res, z0 + (j + 0.5) * res);
  };
  for (const a of awnings) {
    const cx = a.x + a.nx * a.depth / 2, cz = a.z + a.nz * a.depth / 2;
    if (cx < x0 - 8 || cz < z0 - 8 || cx > x0 + n * res + 8 || cz > z0 + n * res + 8) continue;
    const v = code(a.y - base(cx, cz));
    cells(cx, cz, Math.hypot(a.len, a.depth) / 2, (k, x, z) => {
      const s = (x - a.x) * a.ux + (z - a.z) * a.uz, d = (x - a.x) * a.nx + (z - a.z) * a.nz;
      if (Math.abs(s) <= a.len / 2 && d > -1.5 && d < a.depth - 0.15) win[k] = v;       // (a little into the wall, or its foot reads wet)
    });
  }
  for (const [cx, cz, r, y] of deckDiscs(x0, z0, x0 + n * res, z0 + n * res)) {
    const c = y - base(cx, cz);
    if (c < 1.6) continue;
    const v = code(c);
    cells(cx, cz, r, (k, x, z) => { if ((x - cx) ** 2 + (z - cz) ** 2 < r * r && (!win[k] || v < win[k])) win[k] = v; });
  }
  // A building over the street.
  for (const o of overhead) cells(o.x, o.z, o.r, (k, x, z) => { if (inRing(o.ring, x, z)) win[k] = code(o.y - base(x, z)); });
  // A footbridge's own canopy, over its deck: the rain stops up there, for the deck and for what is under it.
  for (const [cx, cz, r, y] of canopyDiscs(x0, z0, x0 + n * res, z0 + n * res))
    cells(cx, cz, r, (k, x, z) => { if ((x - cx) ** 2 + (z - cz) ** 2 < r * r) win[k] = code(y - base(x, z)); });
  return win;
}
// The height of the cover's underside at a world point, null under open sky, undefined outside the picture.
export function coverAt(x, z) {
  const i = Math.floor((x - X0) / RES), j = Math.floor((z - Z0) / RES);
  if (!win || i < 0 || j < 0 || i >= N || j >= N) return undefined;
  const v = win[j * N + i];
  return v ? base(x, z) + (v - 128) / 5 : null;
}
