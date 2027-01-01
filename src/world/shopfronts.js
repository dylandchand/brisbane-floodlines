// Shop signs and fronts on the CBD's buildings (called by city.js). Which shop stands where is worked out offline
// (tools/cbd/shops.mjs): buildings.json `sn` lists each one sure enough to name as [x, y, name, kind, run, s0, s1], its
// front being run `run` of the building's walls (shopwalls.js) from s0 to s1 metres along it. Here those fronts become
// what the facade shader draws: a fascia, a window and a room of the shop's own width and kind.
//
// The wall is cut at the shops' edges (`shopAttrs`), so each front is its own piece of wall carrying its own values, and
// widths can differ with no attribute added (the city mesh is at WebGPU's eight vertex buffers):
//   street = (pavement level, the wall's first and last u, the level the sign must stay under so an awning doesn't hide it)
//   shopn  = (packed name, the front's first and last u, packed id and layout); all 0 off a planned front, where the
//            shader falls back to a grid of 8 m fronts. Packed name: name index + 1 (0 none) + 1024 × kind + 8192 × the
//            lettering's width in 60ths of a name cell. Packed id: id for its random choices + 2048, + 4096 × the kind of
//            entrance (DOORS) + 16384 × where the door stands (0–31, left to right along u; doorSpan).
// u is the distance along a wall as the shader measures it, −nz·x + nx·z in world metres.
//
// The names are plain lettering in a few common faces (which has which is by chance), no logos and no brand's own colours or shapes.
import * as THREE from "three/webgpu";
import { wallRuns, facing, inFlat } from "./shopwalls.js";
import { groundAt } from "./layout.js";
import { hash11, bidOf, litBay } from "./nightlight.js";

const median = v => v.slice().sort((a, b) => a - b)[v.length >> 1];
export const SHOP_FLAG = 1;                              // city.js FLAG.shop
const OPEN = 1e4;                                       // no awning over it
const PLAIN = 7.5, LEAST = 3;                            // a front with no name: about this wide; none under LEAST

// ---- How a front is laid out ----
// Shared by the facade shader (city.js, in TSL) and the parts that stand out from the wall (shopdetail.js). Across the
// front: a pier at each end, one entrance, glass in panes between. Kinds of entrance: 0 a single glass door nearly flush,
// 1 double doors set back in a recess, 2 a wide opening with its glass leaves slid aside, 3 a timber or steel-framed door in
// a shallow recess between narrow panes over a low wall (cafés, dining). Which a shop has is a guess by its kind and width:
// nothing here was measured or photographed.
export const PIER = 0.2, DOORS = { width: [1.0, 1.75, 2.7, 1.0], recess: [0.14, 1.05, 0.3, 0.6], sill: [0.4, 0.14, 0.14, 0.62], pane: [1.7, 2.2, 1.9, 1.05] };
export const TRANSOM = 2.32;                             // over this a door and its windows carry a glazed light
// Chances of each entrance by shop kind (1 clothes … 6 display), and of each kind where the shop isn't known.
const ENTRY = { 1: [0.1, 0.55, 0.35, 0], 2: [0.3, 0.1, 0.6, 0], 3: [0.3, 0.05, 0.15, 0.5], 4: [0.15, 0.15, 0.05, 0.65], 5: [0.45, 0.45, 0.1, 0], 6: [0.35, 0.5, 0.15, 0] };
const KINDS = [0.18, 0.34, 0.56, 0.70, 0.82, 1];
// How many of the fronts whose shop isn't known say nothing: no word on the fascia, a blind half down or frosted glass on most (city.js),
// offices and showrooms more than cafés. With a word on every one, PHONES and SHOES outnumbered the shops that are really there.
const QUIET = 0.5;
const pickBy = (shares, r) => { let k = 0; while (k < shares.length - 1 && (r -= shares[k]) > 0) k++; return k; };
const chance = (a, b, c = 0) => { let h = Math.imul(a + 1013, 2654435761) ^ Math.imul(b + 977, 2246822519) ^ Math.imul(c + 31, 3266489917); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
// The door's opening on a front `fw` wide: from, to (m from the front's first u).
export const doorSpan = (type, q, fw) => { const w = DOORS.width[type], a = PIER + Math.max(0, fw - 2 * PIER - w) * q / 31; return [a, Math.min(a + w, fw - PIER)]; };
// Up the front (m over its floor), from its height h0: the glass's head, and the sign's foot and top. Under a low awning
// the door keeps at least 2.1 m and the sign gets what is left. (city.js has the same sums in TSL.)
export const signSpan = h0 => { const head = Math.max(h0 * 0.72, Math.min(2.15, h0 * 0.83)); return { head, lo: Math.max(h0 * 0.78, head + 0.05), hi: h0 * 0.95 }; };
function layOut(c, k, i, fixed) {
  const fw = c.c1 - c.c0, kind = c.kind, r = n => chance(k, c.id, n);
  let type = pickBy(ENTRY[kind], r(1));
  if (fixed != null) type = 1;                          // the building's own front door is here
  if (type === 2 && fw < 5) type = 0;
  if (type === 1 && fw < 4.2) type = 0;
  const w = DOORS.width[type], free = Math.max(0, fw - 2 * PIER - w);
  let t = fixed != null ? (fixed - c.c0 - PIER - w / 2) / (free || 1) : r(2) < (type === 1 ? 0.6 : type === 2 ? 0.7 : 0.25) ? 0.5 : r(3) < 0.5 ? 0.06 + r(4) * 0.2 : 0.94 - r(4) * 0.2;
  t = Math.min(1, Math.max(0, t));
  if (t * free < 0.75) t = 0; else if ((1 - t) * free < 0.75) t = 1;   // no sliver of glass beside the door
  c.type = type; c.q = Math.round(t * 31);
}

// The fronts planned on each building: { names: [string], runs: Map(building index → [run]), placed, dropped, at }. Each run
// carries `cells` [{ c0, c1, id, value, lid }] in u, end to end over the wall: the named fronts and, where the building is one
// with shopfronts (`fronted(k)`), nameless ones over the rest of its walls. `awnings` (footpath.json) hang in front.
export function* placeShops(buildings, { ox, oz, skip, fronted, awnings }) {
  const words = [], names = [], index = new Map(), runs = new Map(), at = [];
  W2 = [ox, oz];
  let placed = 0, dropped = 0;
  const one = (b, k) => {
    if (b.hidden || b.open || (b.mh || 0) > 2 || skip(k)) return;
    const list = b.sn?.filter(q => q.length > 6) || [], full = fronted(k);   // without a front (an older file): not drawn
    if (!list.length && !full) return;
    const walls = wallRuns(b), byRun = new Map(full ? walls.map((w, r) => [r, []]) : []);
    for (const [, , name, kind, r, s0, s1] of list) {
      if (!walls[r]) { dropped++; continue; }
      if (!index.has(name)) { index.set(name, names.length); names.push(name); }
      (byRun.get(r) || byRun.set(r, []).get(r)).push({ s0, s1, value: index.get(name) + 1 + 1024 * kind, kind, name });
    }
    const out = [];
    for (const [r, shops] of byRun) {
      const w = walls[r], len = Math.hypot(w.bx - w.ax, w.by - w.ay), [nx, nz] = facing(w);
      if (len < LEAST) continue;
      const over = lids(awnings, w, len);
      const X0 = w.ax - ox, Z0 = w.ay - oz, X1 = w.bx - ox, Z1 = w.by - oz, ua = -nz * X0 + nx * Z0, ub = -nz * X1 + nx * Z1, dir = Math.sign(ub - ua) || 1;
      shops.sort((a, b2) => a.s0 - b2.s0);
      const cells = [];
      let s = 0;
      const plain = to => {                              // nameless fronts over the wall from s to `to`
        const gap = to - s;
        if (full && gap >= LEAST) { const n = Math.max(1, Math.round(gap / PLAIN)); for (let i = 0; i < n; i++) cells.push({ a: s + gap * i / n, b: s + gap * (i + 1) / n, value: 0 }); }
      };
      shops.forEach((q, i) => {
        // A sliver too narrow for a front of its own goes to the shop beside it.
        const next = shops[i + 1]?.s0 ?? len, a = q.s0 - s < LEAST ? s : q.s0;
        plain(a);
        const b2 = next - q.s1 < LEAST ? (i < shops.length - 1 ? (q.s1 + next) / 2 : next) : q.s1;
        cells.push({ a, b: b2, value: q.value, kind: q.kind, name: q.name }); s = b2; placed++;
      });
      plain(len);
      for (const c of cells) {
        const p = ua + dir * c.a, q = ua + dir * c.b;
        c.lid = OPEN;
        for (const [a, b3, y, deep] of over) if (Math.min(b3, c.b) - Math.max(a, c.a) > 0.3 && y < c.lid) { c.lid = y; c.deep = deep; }
        c.c0 = Math.min(p, q); c.c1 = Math.max(p, q); c.id = Math.round((c.c0 + c.c1) / 2 / LEAST); c.k = k;
        // A front whose shop isn't known: a kind by chance, and a plain word for it over the door (GENERIC).
        if (!c.kind) {
          const h = chance(k, c.id); c.quiet = chance(k, c.id, 13) < QUIET; c.kind = c.quiet ? (h < 0.6 ? 5 : h < 0.85 ? 6 : 1) : 1 + KINDS.findIndex(x => h < x); c.value = 1024 * c.kind;
          // (Not a word that is already up along this wall, while there are others.)
          if (!c.quiet) { let w = Math.floor(chance(k, c.id, 9) * WORDS); for (let n = 0; n < WORDS && cells.some(o => o !== c && o.word === (c.kind - 1) * WORDS + w); n++) w = (w + 1) % WORDS; c.word = (c.kind - 1) * WORDS + w; words.push(c); }
        }
        const d = b.door, du = d && d[2] * nx + d[3] * nz > 0.9 && Math.abs((d[0] - w.ax) * nx + (d[1] - w.ay) * nz) < 0.5 ? -nz * (d[0] - ox) + nx * (d[1] - oz) : NaN;
        layOut(c, k, 0, du > c.c0 && du < c.c1 ? du : null);
        const um = (c.c0 + c.c1) / 2, off = nx * X0 + nz * Z0;
        if (c.name) at.push([-nz * um + nx * off, nx * um + nz * off, nx, nz, c.name]);   // for console checks: the sign's middle, the way it faces
      }
      out.push({ nx, nz, c: nx * X0 + nz * Z0, u0: Math.min(ua, ub), u1: Math.max(ua, ub), cells });
    }
    if (out.length) runs.set(k, out);
  };
  for (let k = 0; k < buildings.length; k++, yield) one(buildings[k], k);
  for (const c of words) c.value += names.length + c.word + 1;   // the words come after the names in the atlas
  return { names, runs, placed, dropped, at };
}

// The awnings over a run of wall: [from, to (metres along it), the level a sign must stay under, how far out it reaches]. footpath.js hangs each strip as
// level pieces about 10 m long, each h above the ground under its middle, with a fascia reaching 0.45 m below that.
function lids(awnings, w, len) {
  const tx = (w.bx - w.ax) / len, ty = (w.by - w.ay) / len, out = [];
  for (const [h, x0, y0, x1, y1, nx, ny, depth] of awnings || []) {
    if (nx * w.nx + ny * w.ny < 0.9 || Math.abs(((x0 + x1) / 2 - w.ax) * w.nx + ((y0 + y1) / 2 - w.ay) * w.ny) > 2) continue;
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 10));
    for (let i = 0; i < n; i++) {
      const at = t => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t], s = t => { const [x, y] = at(t); return (x - w.ax) * tx + (y - w.ay) * ty; };
      const [mx, my] = at((i + 0.5) / n), a = s(i / n), b = s((i + 1) / n);
      if (Math.max(a, b) < 0 || Math.min(a, b) > len) continue;
      out.push([Math.min(a, b), Math.max(a, b), groundAt(mx + nx * depth / 2 - W2[0], my + ny * depth / 2 - W2[1]) + h - 0.55, depth]);
    }
  }
  return out;
}
let W2 = [0, 0];
// A front under balconies (city.js `balconies`: [x, z, ux, uz, nx, nz, length, depth, floor level], from `first` on) keeps its sign below
// the lowest over it, as it does under an awning.
export function underSlabs(runs, slabs, first) {
  if (runs) for (let i = first; i < slabs.length; i++) {
    const [x, z, , , nx, nz, len, deep, y] = slabs[i], lid = y - 0.22 - 0.33;   // its underside, and room for a shadow line
    for (const r of runs) if (r.nx * nx + r.nz * nz > 0.99 && Math.abs(r.nx * x + r.nz * z - r.c) < 0.7)
      for (const q of r.cells) { const u = -r.nz * x + r.nx * z; if (Math.min(q.c1, u + len / 2) - Math.max(q.c0, u - len / 2) > 0.1 && lid < q.lid) { q.lid = lid; q.deep = deep; } }
  }
}

// How deep the building is behind each run of wall: from points along it (every 2 m, 3 to 9 of them), the distance
// inward to the far side of the footprint (any of its rings, courtyards included), the median of those. A kiosk
// 4 m across is 4 m deep; a block's street wall, as far as its back wall. 0 where nothing was found. The rooms
// behind the glass (roomsBehind) are kept inside it. In world metres along u as the shader measures it.
export function wallSpans(b, ox, oz) {
  const rings = b.rings, out = [];
  const hit = (px, py, dx, dy) => {
    let best = Infinity;
    for (const r of rings) {
      const m = r.length / 2;
      for (let e = 0; e < m; e++) {
        const ax = r[2 * e], ay = r[2 * e + 1], ex = r[2 * ((e + 1) % m)] - ax, ey = r[2 * ((e + 1) % m) + 1] - ay;
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const qx = ax - px, qy = ay - py, t = (qx * ey - qy * ex) / den, s2 = (qx * dy - qy * dx) / den;
        if (t > 0.05 && s2 >= 0 && s2 <= 1 && t < best) best = t;
      }
    }
    return best;
  };
  for (const w of wallRuns(b)) {
    const len = Math.hypot(w.bx - w.ax, w.by - w.ay);
    if (len < 0.5) continue;
    const n = Math.max(3, Math.min(9, Math.ceil(len / 2))), d = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = w.ax + (w.bx - w.ax) * t - w.nx * 0.02, y = w.ay + (w.by - w.ay) * t - w.ny * 0.02;
      const h = hit(x, y, -w.nx, -w.ny);
      if (h < 500) d.push(h);
    }
    const [nx, nz] = facing(w), X0 = w.ax - ox, Z0 = w.ay - oz, X1 = w.bx - ox, Z1 = w.by - oz, ua = -nz * X0 + nx * Z0, ub = -nz * X1 + nx * Z1;
    out.push({ nx, nz, c: nx * X0 + nz * Z0, u0: Math.min(ua, ub), u1: Math.max(ua, ub), depth: d.length ? median(d) : 0 });
  }
  return out;
}

// The run a point of wall lies on: same facing, nearest plane, within its ends; and the front on it there. Along the wall is measured
// by the run's own direction, not the wall's: a run joins edges that turn a little, and 1° is 7 m of it at 400 m from the middle.
const run = (list, nx, nz, x, z) => {
  let best = null, near = 0.7;                           // (the most any shop wall bows off its line, Dec 2026: 0.65 m)
  for (const r of list || []) {
    const d = Math.abs(r.nx * x + r.nz * z - r.c), u = -r.nz * x + r.nx * z;
    if (d < near && r.nx * nx + r.nz * nz > 0.99 && u > r.u0 - 0.3 && u < r.u1 + 0.3) { best = r; near = d; }
  }
  return best;
};
const cellAt = (r, x, z) => { const u = r && -r.nz * x + r.nx * z; return r?.cells.find(c => u >= c.c0 && u <= c.c1); };

// Cut g's side triangles on the runs that carry fronts at the fronts' edges, every attribute interpolated. New triangles go
// after the old ones' places, so the caps (first in an extrusion) keep theirs. g must not be indexed.
function cutWalls(g, runs) {
  const names = Object.keys(g.attributes), A = names.map(k => g.attributes[k]), n = A[0].count;
  const P = g.attributes.position.array, N = g.attributes.normal.array, size = A.map(a => a.itemSize), out = A.map(() => []);
  const put = v => v.forEach((x, i) => { for (const y of x) out[i].push(y); });
  const vert = i => A.map((a, j) => Array.from(a.array.subarray(i * size[j], (i + 1) * size[j])));
  const lerp = (a, b, t) => a.map((x, j) => x.map((v, c) => v + (b[j][c] - v) * t));
  const ip = names.indexOf("position");
  let cut = false;
  for (let v = 0; v + 2 < n; v += 3) {
    const nx = N[v * 3], nz = N[v * 3 + 2], cx = (P[v * 3] + P[v * 3 + 3] + P[v * 3 + 6]) / 3, cz = (P[v * 3 + 2] + P[v * 3 + 5] + P[v * 3 + 8]) / 3;
    const r = Math.abs(N[v * 3 + 1]) > 0.5 ? null : run(runs, nx, nz, cx, cz);
    const uOf = x => -r.nz * x[ip][0] + r.nx * x[ip][2];
    let pieces = [[vert(v), vert(v + 1), vert(v + 2)]];
    if (r) for (const u of new Set(r.cells.flatMap(c => [c.c0, c.c1]))) {
      const next = [];
      for (const poly of pieces) {
        const d = poly.map(x => uOf(x) - u);
        if (d.every(x => x > -0.01) || d.every(x => x < 0.01)) { next.push(poly); continue; }
        const lo = [], hi = [];
        poly.forEach((p, i) => {
          const j = (i + 1) % poly.length;
          if (d[i] <= 0) lo.push(p); if (d[i] >= 0) hi.push(p);
          if (d[i] * d[j] < 0) { const m = lerp(p, poly[j], d[i] / (d[i] - d[j])); lo.push(m); hi.push(m); }
        });
        next.push(lo, hi); cut = true;
      }
      pieces = next;
    }
    for (const poly of pieces) for (let i = 1; i + 1 < poly.length; i++) { put(poly[0]); put(poly[i]); put(poly[i + 1]); }
  }
  if (cut) names.forEach((k, j) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(out[j]), size[j])));
}

// `street` and `shopn` on g (see the head of this file) for its fronts (`runs`), and on every other side triangle lying on one of
// the building's walls (`spans`, wallSpans) that wall's ends, so a front with no plan can centre its word on the part of it this
// wall carries, and the building's depth behind the wall packed into facade2's flags (+ 32 × depth in half metres; flags
// themselves stay under 32). A planned front makes its piece of wall a shopfront whatever the building's own style says.
export function shopAttrs(g, runs, spans = null) {
  if (runs) cutWalls(g, runs);
  const n = g.attributes.position.count, w = new Float32Array(n * 4), nm = new Float32Array(n * 4), st = g.attributes.street.array;
  for (let v = 0; v < n; v++) w[v * 4] = st[v];
  if (runs) levels(g, runs, st);
  if (runs || spans) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, F = g.attributes.facade2?.array;
    for (let v = 0; v + 2 < n; v += 3) {
      const nx = N[v * 3], nz = N[v * 3 + 2];
      if (Math.abs(N[v * 3 + 1]) > 0.5) continue;
      const cx = (P[v * 3] + P[v * 3 + 3] + P[v * 3 + 6]) / 3, cz = (P[v * 3 + 2] + P[v * 3 + 5] + P[v * 3 + 8]) / 3;
      const r = run(runs, nx, nz, cx, cz), cell = cellAt(r, cx, cz), s2 = run(spans, nx, nz, cx, cz);
      // A run joins edges that turn by up to 4°, and u is measured along each edge's own direction: the ends as this edge measures them.
      const here = (q, x) => { const X = -q.nz * x + q.nx * q.c, Z = q.nx * x + q.nz * q.c; return -nz * X + nx * Z; };
      for (let i = v; i < v + 3; i++) {
        if (cell && F && !(F[i * 4 + 3] % 2)) F[i * 4 + 3] += SHOP_FLAG;
        if (s2) { w[i * 4 + 1] = here(s2, s2.u0); w[i * 4 + 2] = here(s2, s2.u1); if (F) F[i * 4 + 3] = (F[i * 4 + 3] % 32) + 32 * Math.min(120, Math.round(s2.depth * 2)); }
        if (cell) { if (cell.floor != null) w[i * 4] = cell.floor; if (F) F[i * 4 + 2] = 0;   // its own floor; the building's front door is this front's (layOut)
          w[i * 4 + 1] = here(r, r.u0); w[i * 4 + 2] = here(r, r.u1); w[i * 4 + 3] = cell.lid; nm[i * 4] = cell.value + 8192 * (cell.w || 0); nm[i * 4 + 1] = here(r, cell.c0); nm[i * 4 + 2] = here(r, cell.c1); nm[i * 4 + 3] = cell.id + 2048 + 4096 * cell.type + 16384 * cell.q; }
      }
    }
  }
  g.setAttribute("street", new THREE.BufferAttribute(w, 4));
  g.setAttribute("shopn", new THREE.BufferAttribute(nm, 4));
}

// Each front's floor: the pavement's level at its own door, all along it, so its head, sign and glass are level as a real
// front's are; the pavement climbs over its foot on one side and shows a plinth on the other. And what shopdetail.js needs
// to stand its parts on the wall: the front's height as the shader works it out, the building's seed and wall colour.
function levels(g, runs, st) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, A = g.attributes.facade?.array, B = g.attributes.facade2?.array, K = g.attributes.color?.array, n = g.attributes.position.count;
  if (!A || !B) return;
  for (let v = 0; v + 2 < n; v += 3) {
    if (Math.abs(N[v * 3 + 1]) > 0.5) continue;
    const nx = N[v * 3], nz = N[v * 3 + 2], cx = (P[v * 3] + P[v * 3 + 3] + P[v * 3 + 6]) / 3, cz = (P[v * 3 + 2] + P[v * 3 + 5] + P[v * 3 + 8]) / 3;
    const r = run(runs, nx, nz, cx, cz), c = cellAt(r, cx, cz);
    if (!c) continue;
    c.at ||= [];
    // The front as it lies on the wall itself, on the edge that carries most of it: what stands out from it goes by this (shopdetail.js, people.js).
    const A2 = Math.hypot(P[v * 3 + 3] - P[v * 3], P[v * 3 + 4] - P[v * 3 + 1], P[v * 3 + 5] - P[v * 3 + 2]) * Math.hypot(P[v * 3 + 6] - P[v * 3], P[v * 3 + 7] - P[v * 3 + 1], P[v * 3 + 8] - P[v * 3 + 2]);
    if (!(c.most >= A2)) {
      const on = u => -nz * (-r.nz * u + r.nx * r.c) + nx * (r.nx * u + r.nz * r.c), l = Math.hypot(nx, nz) || 1;
      c.most = A2; c.face = { nx: nx / l, nz: nz / l, c: (nx * cx + nz * cz) / l, c0: on(c.c0) / l, c1: on(c.c1) / l };
    }
    for (let i = v; i < v + 3; i++) c.at.push([-r.nz * P[i * 3] + r.nx * P[i * 3 + 2], st[i]]);
    c.base = A[v * 3]; c.top = A[v * 3 + 1]; c.style = A[v * 3 + 2]; c.storey = B[v * 4]; c.wall = [K[v * 3], K[v * 3 + 1], K[v * 3 + 2]];
  }
  for (const r of runs) for (const c of r.cells) if (c.at) {
    const [d0, d1] = doorSpan(c.type, c.q, c.c1 - c.c0), u = c.c0 + (d0 + d1) / 2;
    let a = null, b = null;                             // the street either side of the door
    for (const p of c.at) { if (p[0] <= u && (!a || p[0] > a[0])) a = p; if (p[0] >= u && (!b || p[0] < b[0])) b = p; }
    a ||= b; b ||= a;
    c.floor = a[1] + (b[1] - a[1]) * (b[0] - a[0] > 0.01 ? (u - a[0]) / (b[0] - a[0]) : 0);
    // The front's height: city.js `h0`.
    const g0 = c.storey * (c.style >= 2 && c.style <= 4 ? 1.12 : 1.3), L = c.base + g0, cl = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
    c.h0 = cl(Math.min(Math.max(L - c.floor, 3.3), g0 + 1.2, (c.lid - c.floor) / 0.95, c.top - c.floor - 0.4), 2.6, 12);
    c.bid = bidOf(c.base, c.top); c.lit = litBay(2 * c.id, c.bid);
    delete c.at; delete c.most;
  }
}
// The shader's per-front draws, repeated here so the parts match the paint (its hash, in single precision).
const f = Math.fround;
export const frontHash = (c, a, b = 0) => hash11(f(f(f(f(c.id) * f(a)) + c.bid) + f(b)));

// The planned front a point of wall lies on, for what other modules hang there (doors.js's street numbers): from a building's
// runs, the wall's outward normal and a point (world metres), or null.
export const frontAt = (runs, nx, nz, x, z) => { const c = cellAt(run(runs, nx, nz, x, z), x, z); return c?.floor != null ? c : null; };

// The lit ground-storey windows of planned fronts, for the light they throw on the pavement (nightlight.js litBay): one piece of
// frontage per front, its seed shifted so the same fronts come out lit there as in the facade shader (which lights a planned
// front whole, by its id). nightlight.js counts cells of `cellW` from u = 0; one huge cell each side of 0 holds a front.
export function shopFrontage(runs, bid) {
  const out = [], W = 1e6;
  for (const r of runs) for (const c of r.cells) {
    if (c.behind) continue;                              // another building's wall stands before it (twinwalls.js)
    const p = u => ({ x: -r.nz * u + r.nx * r.c, z: r.nx * u + r.nz * r.c });
    for (const [lo, hi, cell] of [[c.c0, Math.min(c.c1, -1e-3), -1], [Math.max(c.c0, 0), c.c1, 0]]) {
      if (hi - lo < 0.3) continue;
      const a = p(lo), b = p(hi);
      out.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, nx: r.nx, nz: r.nz, cellW: W, bid: bid + 11 * (2 * c.id - cell) / 2.3, power: 1 });
    }
  }
  return out;
}
export const onFront = (runs, nx, nz, x, z) => !!run(runs, nx, nz, x, z);

// The names, lettered in a canvas atlas: cells of 512 × 52 px (a fascia's 7.8 × 0.8 m), four across, three names to a
// cell, one in each colour channel (drawn additively), white on black: coverage, not colour, which the shader inks.
// Four plain faces (FACES) by a hash of the name, mostly the bold condensed sans in mixed case, some in capitals, squeezed
// to fit. Half size on the low tier.
// After the names come the words for fascias with no mapped name (GENERIC, WORDS a kind), drawn no wider than
// GENERIC_W of a cell so the shader can size them to the fascia without knowing each word's width.
const SIGN_FONT = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
// [font, weight, always capitals, letter spacing in ems, size]
const FACES = [
  [SIGN_FONT, "bold", false, 0, 1], [SIGN_FONT, "bold", false, 0, 1],
  ['Georgia, "Times New Roman", serif', "bold", false, 0.01, 0.94],
  ['"Helvetica Neue", Arial, sans-serif', "bold", true, 0.12, 0.8],
  ['"Trebuchet MS", "Segoe UI", Arial, sans-serif', "bold", false, 0, 0.96],
];
// By shop kind (tools/cbd/shopnames.mjs KIND): 1 clothes, 2 shelves, 3 café, 4 dining, 5 desks, 6 display.
export const WORDS = 9, GENERIC_W = 0.42;
const GENERIC = [
  ["FASHION", "BOUTIQUE", "SHOES", "Denim Co.", "MENSWEAR", "Tailor", "SPORTSWEAR", "Swimwear", "Hats & Bags"],
  ["PHARMACY", "NEWSAGENT", "CONVENIENCE", "BOOKS", "Chemist", "Grocer", "HEALTH FOOD", "Stationery", "ART SUPPLIES"],
  ["CAFE", "ESPRESSO", "BAKERY", "Espresso Bar", "GELATO", "Coffee", "JUICE BAR", "Tea House", "SANDWICHES"],
  ["RESTAURANT", "BAR", "SUSHI", "THAI", "Pizzeria", "NOODLES", "Grill", "Dumplings", "WINE BAR"],
  ["BANK", "TRAVEL", "OPTOMETRIST", "Hair Studio", "REAL ESTATE", "Dentist", "PHYSIOTHERAPY", "Currency Exchange", "BARBER"],
  ["GIFTS", "PHONES", "JEWELLERY", "Homewares", "FLOWERS", "Picture Framing", "LIGHTING", "Souvenirs", "GALLERY"],
].flat();
const lettered = name => { const caps = name.length < 18 && (name.charCodeAt(0) * 7 + name.length) % 3 === 0; return { caps, text: caps ? name.toUpperCase() : name }; };
export function nameAtlas(mapped, runs, scale) {
  const names = mapped.concat(GENERIC), first = mapped.length;
  const CW = Math.round(512 * scale), CH = Math.round(52 * scale), cols = 4, rows = Math.max(1, Math.ceil(names.length / 3 / cols));
  const cv = document.createElement("canvas"); cv.width = cols * CW; cv.height = rows * CH;
  const ctx = cv.getContext("2d"), wide = [];
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.globalCompositeOperation = "lighter";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  names.forEach((name, i) => {
    const cell = Math.floor(i / 3), x = (cell % cols + 0.5) * CW, y = (Math.floor(cell / cols) + 0.54) * CH;
    const word = i >= first, plain = word ? { caps: name === name.toUpperCase(), text: name } : lettered(name);
    let h = i * 7; for (let k = 0; k < name.length; k++) h = (h * 31 + name.charCodeAt(k)) >>> 0;
    const [font, weight, up, gap, size] = FACES[name.length > 22 ? 0 : (h >>> 3) % FACES.length], caps = up || plain.caps, text = up ? name.toUpperCase() : plain.text;
    const px = Math.round(CH * (caps ? 0.56 : 0.64) * size);
    ctx.font = `${weight} ${px}px ${font}`;
    if ("letterSpacing" in ctx) ctx.letterSpacing = (gap * px).toFixed(1) + "px";
    ctx.fillStyle = ["#ff0000", "#00ff00", "#0000ff"][i % 3];
    const full = Math.max(1, ctx.measureText(text).width), k = Math.min(1, CW * (word ? GENERIC_W : 0.92) / full);
    wide[i] = Math.ceil(Math.min(1, full * k / CW + 0.03) * 60);
    ctx.save(); ctx.translate(x, y); ctx.scale(k, 1); ctx.fillText(text, 0, 0); ctx.restore();
  });
  // Each named front learns how wide its lettering is, so a short name stays full size on a narrow front.
  for (const list of runs.values()) for (const r of list) for (const c of r.cells) if (c.value % 1024) c.w = wide[c.value % 1024 - 1];
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex, cols, rows, first };
}
export { inFlat };
