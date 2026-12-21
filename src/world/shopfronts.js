// Shop signs and fronts on the CBD's buildings (called by city.js). Which shop stands where is worked out offline
// (tools/cbd/shops.mjs): buildings.json `sn` lists each one sure enough to name as [x, y, name, kind, run, s0, s1], its
// front being run `run` of the building's walls (shopwalls.js) from s0 to s1 metres along it. Here those fronts become
// what the facade shader draws: a fascia, a window and a room of the shop's own width and kind.
//
// The wall is cut at the shops' edges (`shopAttrs`), so each front is its own piece of wall carrying its own values, and
// widths can differ with no attribute added (the city mesh is at WebGPU's eight vertex buffers):
//   street = (pavement level, the wall's first and last u, the level the sign must stay under so an awning doesn't hide it)
//   shopn  = (packed name, the front's first and last u, an id for its random choices); all 0 off a planned front, where
//            the shader falls back to a grid of 8 m fronts. Packed: name index + 1 (0 none) + 1024 × kind + 8192 × the
//            lettering's width in 60ths of a name cell.
// u is the distance along a wall as the shader measures it, −nz·x + nx·z in world metres.
//
// The names are plain lettering in one face, no logos and no brand's own colours or shapes.
import * as THREE from "three/webgpu";
import { wallRuns, inFlat } from "./shopwalls.js";
import { groundAt } from "./layout.js";

const median = v => v.slice().sort((a, b) => a - b)[v.length >> 1];
export const SHOP_FLAG = 1;                              // city.js FLAG.shop
const OPEN = 1e4;                                       // no awning over it
const PLAIN = 7.5, LEAST = 3;                            // a front with no name: about this wide; none under LEAST

// The fronts planned on each building: { names: [string], runs: Map(building index → [run]), placed, dropped, at }. Each run
// carries `cells` [{ c0, c1, id, value, lid }] in u, end to end over the wall: the named fronts and, where the building is one
// with shopfronts (`fronted(k)`), nameless ones over the rest of its walls. `awnings` (footpath.json) hang in front.
export function placeShops(buildings, { ox, oz, skip, fronted, awnings }) {
  const names = [], index = new Map(), runs = new Map(), at = [];
  W2 = [ox, oz];
  let placed = 0, dropped = 0;
  buildings.forEach((b, k) => {
    if (b.hidden || b.open || (b.mh || 0) > 2 || skip(k)) return;
    const list = b.sn?.filter(q => q.length > 6) || [], full = fronted(k);   // without a front (an older file): not drawn
    if (!list.length && !full) return;
    const walls = wallRuns(b), byRun = new Map(full ? walls.map((w, r) => [r, []]) : []);
    for (const [, , name, kind, r, s0, s1] of list) {
      if (!walls[r]) { dropped++; continue; }
      if (!index.has(name)) { index.set(name, names.length); names.push(name); }
      (byRun.get(r) || byRun.set(r, []).get(r)).push({ s0, s1, value: index.get(name) + 1 + 1024 * kind, name });
    }
    const out = [];
    for (const [r, shops] of byRun) {
      const w = walls[r], len = Math.hypot(w.bx - w.ax, w.by - w.ay), nx = w.nx, nz = w.ny;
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
        cells.push({ a, b: b2, value: q.value, name: q.name }); s = b2; placed++;
      });
      plain(len);
      for (const c of cells) {
        const p = ua + dir * c.a, q = ua + dir * c.b;
        c.lid = over.reduce((m, [a, b3, y]) => Math.min(b3, c.b) - Math.max(a, c.a) > 0.3 ? Math.min(m, y) : m, OPEN);
        c.c0 = Math.min(p, q); c.c1 = Math.max(p, q); c.id = Math.round((c.c0 + c.c1) / 2 / LEAST);
        const um = (c.c0 + c.c1) / 2, off = nx * X0 + nz * Z0;
        if (c.name) at.push([-nz * um + nx * off, nx * um + nz * off, nx, nz, c.name]);   // for console checks: the sign's middle, the way it faces
      }
      out.push({ nx, nz, c: nx * X0 + nz * Z0, u0: Math.min(ua, ub), u1: Math.max(ua, ub), cells });
    }
    if (out.length) runs.set(k, out);
  });
  return { names, runs, placed, dropped, at };
}

// The awnings over a run of wall: [from, to (metres along it), the level a sign must stay under]. footpath.js hangs each strip as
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
      out.push([Math.min(a, b), Math.max(a, b), groundAt(mx + nx * depth / 2 - W2[0], my + ny * depth / 2 - W2[1]) + h - 0.55]);
    }
  }
  return out;
}
let W2 = [0, 0];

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
    const X0 = w.ax - ox, Z0 = w.ay - oz, X1 = w.bx - ox, Z1 = w.by - oz, ua = -w.ny * X0 + w.nx * Z0, ub = -w.ny * X1 + w.nx * Z1;
    out.push({ nx: w.nx, nz: w.ny, c: w.nx * X0 + w.ny * Z0, u0: Math.min(ua, ub), u1: Math.max(ua, ub), depth: d.length ? median(d) : 0 });
  }
  return out;
}

// The run a point of wall lies on: same facing, same plane, within its ends.
const run = (list, nx, nz, cx, cz, cu) => list?.find(r => r.nx * nx + r.nz * nz > 0.99 && Math.abs(r.nx * cx + r.nz * cz - r.c) < 0.3 && cu > r.u0 - 0.3 && cu < r.u1 + 0.3);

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
    const r = Math.abs(N[v * 3 + 1]) > 0.5 ? null : run(runs, nx, nz, cx, cz, -nz * cx + nx * cz);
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
  if (runs || spans) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, F = g.attributes.facade2?.array;
    for (let v = 0; v + 2 < n; v += 3) {
      const nx = N[v * 3], nz = N[v * 3 + 2];
      if (Math.abs(N[v * 3 + 1]) > 0.5) continue;
      const cx = (P[v * 3] + P[v * 3 + 3] + P[v * 3 + 6]) / 3, cz = (P[v * 3 + 2] + P[v * 3 + 5] + P[v * 3 + 8]) / 3, cu = -nz * cx + nx * cz;
      const r = run(runs, nx, nz, cx, cz, cu), cell = r?.cells.find(c => cu >= c.c0 && cu <= c.c1), s2 = run(spans, nx, nz, cx, cz, cu);
      // A run joins edges that turn by up to 4°, and u is measured along each edge's own direction: the ends as this edge measures them.
      const here = (q, x) => { const X = -q.nz * x + q.nx * q.c, Z = q.nx * x + q.nz * q.c; return -nz * X + nx * Z; };
      for (let i = v; i < v + 3; i++) {
        if (cell && F && !(F[i * 4 + 3] % 2)) F[i * 4 + 3] += SHOP_FLAG;
        if (s2) { w[i * 4 + 1] = here(s2, s2.u0); w[i * 4 + 2] = here(s2, s2.u1); if (F) F[i * 4 + 3] = (F[i * 4 + 3] % 32) + 32 * Math.min(120, Math.round(s2.depth * 2)); }
        if (cell) { w[i * 4 + 1] = here(r, r.u0); w[i * 4 + 2] = here(r, r.u1); w[i * 4 + 3] = cell.lid; nm[i * 4] = cell.value + 8192 * (cell.w || 0); nm[i * 4 + 1] = here(r, cell.c0); nm[i * 4 + 2] = here(r, cell.c1); nm[i * 4 + 3] = cell.id; }
      }
    }
  }
  g.setAttribute("street", new THREE.BufferAttribute(w, 4));
  g.setAttribute("shopn", new THREE.BufferAttribute(nm, 4));
}

// The lit ground-storey windows of planned fronts, for the light they throw on the pavement (nightlight.js litBay): one piece of
// frontage per front, its seed shifted so the same fronts come out lit there as in the facade shader (which lights a planned
// front whole, by its id). nightlight.js counts cells of `cellW` from u = 0; one huge cell each side of 0 holds a front.
export function shopFrontage(runs, bid) {
  const out = [], W = 1e6;
  for (const r of runs) for (const c of r.cells) {
    const p = u => ({ x: -r.nz * u + r.nx * r.c, z: r.nx * u + r.nz * r.c });
    for (const [lo, hi, cell] of [[c.c0, Math.min(c.c1, -1e-3), -1], [Math.max(c.c0, 0), c.c1, 0]]) {
      if (hi - lo < 0.3) continue;
      const a = p(lo), b = p(hi);
      out.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, nx: r.nx, nz: r.nz, cellW: W, bid: bid + 11 * (2 * c.id - cell) / 2.3, power: 1 });
    }
  }
  return out;
}
export const onFront = (runs, nx, nz, x, z) => !!run(runs, nx, nz, x, z, -nz * x + nx * z);

// The names, lettered in a canvas atlas: cells of 512 × 52 px (a fascia's 7.8 × 0.8 m), four across, three names to a
// cell, one in each colour channel (drawn additively), white on black: coverage, not colour, which the shader inks.
// Bold condensed sans in mixed case, a few in capitals, squeezed to fit. Half size on the low tier.
// After the names come the words for fascias with no mapped name (GENERIC, WORDS a kind), drawn no wider than
// GENERIC_W of a cell so the shader can size them to the fascia without knowing each word's width.
const SIGN_FONT = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
// By shop kind (tools/cbd/shopnames.mjs KIND): 1 clothes, 2 shelves, 3 café, 4 dining, 5 desks, 6 display.
export const WORDS = 5, GENERIC_W = 0.42;
const GENERIC = [
  ["FASHION", "BOUTIQUE", "SHOES", "Denim Co.", "MENSWEAR"],
  ["PHARMACY", "NEWSAGENT", "CONVENIENCE", "BOOKS", "Chemist"],
  ["CAFE", "ESPRESSO", "BAKERY", "Espresso Bar", "GELATO"],
  ["RESTAURANT", "BAR", "SUSHI", "THAI", "Pizzeria"],
  ["BANK", "TRAVEL", "OPTOMETRIST", "Hair Studio", "REAL ESTATE"],
  ["GIFTS", "PHONES", "JEWELLERY", "Homewares", "FLOWERS"],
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
    const word = i >= first, { caps, text } = word ? { caps: name === name.toUpperCase(), text: name } : lettered(name);
    ctx.font = `bold ${Math.round(CH * (caps ? 0.56 : 0.64))}px ${SIGN_FONT}`;
    ctx.fillStyle = ["#ff0000", "#00ff00", "#0000ff"][i % 3];
    const full = Math.max(1, ctx.measureText(text).width), k = Math.min(1, CW * (word ? GENERIC_W : 0.92) / full);
    wide[i] = Math.ceil(Math.min(1, full * k / CW + 0.03) * 60);
    ctx.save(); ctx.translate(x, y); ctx.scale(k, 1); ctx.fillText(text, 0, 0); ctx.restore();
  });
  // Each named front learns how wide its lettering is, so a short name stays full size on a narrow front.
  for (const list of runs.values()) for (const r of list) for (const c of r.cells) if (c.value) c.w = wide[c.value % 1024 - 1];
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex, cols, rows, first };
}
export { inFlat };
