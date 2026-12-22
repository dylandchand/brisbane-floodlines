// The city as the bounced light sees it (light-gpu.js): a grid of 2.5 m cells over the whole tile, each with its
// ground, the top of any building, the underside of any deck, canopy or awning over it, the leaves of any crown, and the colours of its
// wall and floor. Built once, a few milliseconds a frame (a generator: `yield` hands the frame back).
import { S, KIND } from "../sim/solver.js";
import { W, cellX, cellZ, meshGround, groundAt } from "../world/layout.js";
import { city, topAt, wallColour } from "../world/city.js";
import { treesNear } from "../world/props.js";
import { deckOver } from "../world/bridges.js";

export const CELL = 2.5;
const NONE = -1e3, HIGH = 1e4;                      // no building; no deck
const FLOOR = { road: [0.075, 0.075, 0.078], park: [0.09, 0.13, 0.05], river: [0.05, 0.055, 0.05], paving: [0.33, 0.31, 0.27] };
const byte = v => Math.round(255 * Math.min(1, Math.max(0, v)));
const pack = ([r, g, b]) => byte(Math.sqrt(r)) | byte(Math.sqrt(g)) << 8 | byte(Math.sqrt(b)) << 16;   // √: finer steps in dark colours

// → { nx, nz, x0, z0, geo: Float32Array (ground, building top, deck underside, leaves), col: Uint32Array (wall, floor, base height as float bits) }
// Leaves: a share of light stopped per metre (6 bits' worth in 1/255 m⁻¹), and the crown's bottom and top above the
// ground in quarter metres, packed as four bytes in a float's bits.
export function* citySolids(slice = 4) {
  const r = S.DX / CELL, nx = S.NX * r, nz = S.NY * r, n = nx * nz, x0 = -nx * CELL / 2, z0 = -nz * CELL / 2;
  const geo = new Float32Array(n * 4), bits = new Uint32Array(geo.buffer), col = new Uint32Array(n * 3), base = new Float32Array(n);
  let t0 = performance.now(), spent = 0;
  const due = () => performance.now() - t0 > slice, rest = () => { spent += performance.now() - t0; };
  // Ground, bilinear between the model's cells, as drawn; decks at the model's 5 m.
  const g = new Float32Array(S.NX * S.NY); for (let c = 0; c < g.length; c++) g[c] = meshGround(cellX(c % S.NX), cellZ((c / S.NX) | 0));
  const deck = new Float32Array(S.NX * S.NY).fill(HIGH);
  for (let j = 0; j < S.NY; j++) {
    for (let i = 0; i < S.NX; i++) { const c = j * S.NX + i, d = deckOver((i - (S.NX - 1) / 2) * S.DX, (j - (S.NY - 1) / 2) * S.DX); if (d < HIGH && d > g[c] + 2) deck[c] = d; }
    if (due()) { rest(); yield; t0 = performance.now(); }
  }
  const at = (i, j) => g[Math.max(0, Math.min(S.NY - 1, j)) * S.NX + Math.max(0, Math.min(S.NX - 1, i))];
  for (let j = 0, k = 0; j < nz; j++) {
    const v = (j + 0.5) / r - 0.5, j0 = Math.floor(v), fv = v - j0;
    for (let i = 0; i < nx; i++, k++) {
      const u = (i + 0.5) / r - 0.5, i0 = Math.floor(u), fu = u - i0, c = Math.floor(j / r) * S.NX + Math.floor(i / r), kind = S.kind[c];
      const y = (at(i0, j0) * (1 - fu) + at(i0 + 1, j0) * fu) * (1 - fv) + (at(i0, j0 + 1) * (1 - fu) + at(i0 + 1, j0 + 1) * fu) * fv;
      geo[k * 4] = y; geo[k * 4 + 1] = NONE; geo[k * 4 + 2] = deck[c]; base[k] = Math.max(y, 0);
      col[k * 3] = pack([0.35, 0.35, 0.35]);
      col[k * 3 + 1] = pack(kind === KIND.ROAD ? FLOOR.road : kind === KIND.PARK ? FLOOR.park : kind === KIND.CHANNEL ? FLOOR.river : FLOOR.paving);
    }
    if (due()) { rest(); yield; t0 = performance.now(); }
  }
  // Buildings: the drawn roof over each cell whose centre lies in the outline (courtyards stay open).
  const D = city.data, ox = D.meta.width / 2, oz = D.meta.height / 2;
  for (let bi = 0; bi < D.buildings.length; bi++) {
    const b = D.buildings[bi]; if (b.hidden) continue;
    const o = b.rings[0]; let X0 = Infinity, X1 = -Infinity, Z0 = Infinity, Z1 = -Infinity;
    for (let i = 0; i < o.length; i += 2) { X0 = Math.min(X0, o[i]); X1 = Math.max(X1, o[i]); Z0 = Math.min(Z0, o[i + 1]); Z1 = Math.max(Z1, o[i + 1]); }
    const i0 = Math.max(0, Math.floor((X0 - ox - x0) / CELL)), i1 = Math.min(nx - 1, Math.ceil((X1 - ox - x0) / CELL)), j0 = Math.max(0, Math.floor((Z0 - oz - z0) / CELL)), j1 = Math.min(nz - 1, Math.ceil((Z1 - oz - z0) / CELL));
    if (i0 > i1 || j0 > j1) continue;
    const canopy = /Piazza/.test(b.name || "");       // South Bank Piazza: fabric on masts over an open floor (southbank.js), not walls
    const { wall: w, glass } = wallColour(bi), c = pack([w.r, w.g, w.b].map(v => v * (1 - glass * 0.85) + 0.03 * glass));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const lx = x0 + (i + 0.5) * CELL + ox, lz = z0 + (j + 0.5) * CELL + oz;
      let inn = false;
      for (const q of b.rings) for (let a = 0, e = q.length - 2; a < q.length; e = a, a += 2)
        if ((q[a + 1] > lz) !== (q[e + 1] > lz) && lx < q[a] + (q[e] - q[a]) * (lz - q[a + 1]) / (q[e + 1] - q[a + 1])) inn = !inn;
      if (!inn) continue;
      const k = j * nx + i;
      if (canopy) { geo[k * 4 + 2] = Math.min(geo[k * 4 + 2], geo[k * 4] + 13); continue; }
      // A canopy or a roof on posts (OSM's building=roof): a lid with open air under it, as city.js draws it.
      if (b.open) { const u = b.base * W.vex + Math.max(b.mh || 0, b.h - 0.6); if (u > geo[k * 4] + 2) geo[k * 4 + 2] = Math.min(geo[k * 4 + 2], u); continue; }
      const t = b.base * W.vex + topAt(bi, lx, lz);
      if (t > geo[k * 4 + 1]) { geo[k * 4 + 1] = t; col[k * 3] = c; }
    }
    if (due()) { rest(); yield; t0 = performance.now(); }
  }
  // Awnings over the footpath (footpath.js draws them as level slabs, a piece every 10 m or so): lids too, in the cells
  // they cover at least four tenths of. Without them the pavement in front of the shops was lit as if under open sky.
  let lids = 0;
  for (const [h, ax, ay, bx, by, wx, wz, depth] of D.footpath?.awnings || []) {
    const L = Math.hypot(bx - ax, by - ay), m = Math.max(1, Math.round(L / 10)), ux = (bx - ax) / L, uz = (by - ay) / L;
    for (let q = 0; q < m; q++) {
      const s0 = q / m * L, s1 = (q + 1) / m * L, cx = ax + ux * (s0 + s1) / 2 + wx * depth / 2 - ox, cz = ay + uz * (s0 + s1) / 2 + wz * depth / 2 - oz;
      const under = groundAt(cx, cz) + h - 0.3, hl = (s1 - s0) / 2, R = hl + depth;
      for (let j = Math.max(0, Math.floor((cz - R - z0) / CELL)); j <= Math.min(nz - 1, Math.floor((cz + R - z0) / CELL)); j++)
        for (let i = Math.max(0, Math.floor((cx - R - x0) / CELL)); i <= Math.min(nx - 1, Math.floor((cx + R - x0) / CELL)); i++) {
          let on = 0;
          for (let a = 0; a < 9; a++) { const px = x0 + (i + (a % 3 + 0.5) / 3) * CELL - cx, pz = z0 + (j + (Math.floor(a / 3) + 0.5) / 3) * CELL - cz; if (Math.abs(px * ux + pz * uz) <= hl && Math.abs(px * wx + pz * wz) <= depth / 2) on++; }
          const k = j * nx + i;
          if (on < 4 || geo[k * 4 + 1] > under) continue;       // (or it is mostly the building behind)
          geo[k * 4 + 2] = Math.min(geo[k * 4 + 2], Math.max(under, geo[k * 4] + 2.2)); lids++;
        }
    }
    if (due()) { rest(); yield; t0 = performance.now(); }
  }
  // Leaves. A cell holds one crown: the union of the blobs over it, and how thick they are there.
  const lo = new Float32Array(n).fill(HIGH), hi = new Float32Array(n).fill(NONE), thick = new Float32Array(n);
  let crowns = 0;
  for (const t of treesNear(0, 0, 1e4) || []) {
    for (const [bx, by, bz, rx, ry] of t.crown || []) {
      crowns++;
      for (let j = Math.max(0, Math.floor((bz - rx - z0) / CELL)); j <= Math.min(nz - 1, Math.floor((bz + rx - z0) / CELL)); j++)
        for (let i = Math.max(0, Math.floor((bx - rx - x0) / CELL)); i <= Math.min(nx - 1, Math.floor((bx + rx - x0) / CELL)); i++) {
          const d = Math.hypot(x0 + (i + 0.5) * CELL - bx, z0 + (j + 0.5) * CELL - bz) / (rx + 0.4); if (d >= 1) continue;
          const h = ry * Math.sqrt(1 - d * d), k = j * nx + i;
          lo[k] = Math.min(lo[k], by - h); hi[k] = Math.max(hi[k], by + h); thick[k] = Math.max(thick[k], 1.1 - d);
        }
    }
    if (due()) { rest(); yield; t0 = performance.now(); }
  }
  for (let k = 0; k < n; k++) {
    let b = 0;
    if (hi[k] > lo[k]) { const y = geo[k * 4]; b = byte(Math.min(0.14, 0.13 * thick[k])) | Math.min(255, Math.max(0, Math.round((lo[k] - y) * 4))) << 8 | Math.min(255, Math.max(0, Math.round((hi[k] - y) * 4))) << 16; }
    bits[k * 4 + 3] = b;                            // (small numbers as float bits: never a NaN, the top byte is 0)
    if (!(k & 0xfff) && due()) { rest(); yield; t0 = performance.now(); }
  }
  // The height the probes stand on: the ground, smoothed over about 30 m, so the grid follows hills without kinks.
  const tmp = new Float32Array(n), R = 6;
  for (let pass = 0; pass < 2; pass++) for (const [src, dst, len, lines, step, stride] of [[base, tmp, nx, nz, 1, nx], [tmp, base, nz, nx, nx, 1]]) {
    for (let l = 0; l < lines; l++) {
      const o = l * stride; let s = 0;
      for (let q = -R; q <= R; q++) s += src[o + Math.max(0, Math.min(len - 1, q)) * step];
      for (let q = 0; q < len; q++) { dst[o + q * step] = s / (2 * R + 1); s += src[o + Math.min(len - 1, q + R + 1) * step] - src[o + Math.max(0, q - R) * step]; }
    }
    rest(); yield; t0 = performance.now();
  }
  const f = new Uint32Array(base.buffer); for (let k = 0; k < n; k++) col[k * 3 + 2] = f[k];
  rest();
  return { nx, nz, x0, z0, geo, col, crowns, lids, ms: Math.round(spent) };
}
// One bit per model cell, set where floodwater stands.
export function wetBits(into) {
  const n = S.NX * S.NY, o = into || new Uint32Array(Math.ceil(n / 32)); o.fill(0);
  for (let c = 0; c < n; c++) if (S.h[c] > 0.05) o[c >> 5] |= 1 << (c & 31);
  return o;
}
