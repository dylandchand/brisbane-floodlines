// Furniture for the CBD's pedestrian malls and squares, for drawing only (src/world/footpath.js; the model never
// sees it). Called by footpath.mjs, which writes it into footpath.json as `plaza`, and adds benches and bins to
// `furniture` (so people sit on them).
//
// OpenStreetMap first, where it maps something inside the place: the Queen Street Mall's four small untagged inner
// rings down its middle (drawn as kiosks on their footprints), its stage (City Sounds), payphones, bubblers, street
// lamps and artworks; garden beds inside King George Square. Then rules, because OSM maps little else:
//
//   the mall      down its middle third (the free width between shopfronts, divided in three): a kiosk every
//                 40–60 m where OSM has none, a tall light pole every 25 m (alternating sides of the middle third),
//                 a planter with a bench either side and now and then a bin every 15 m or so between kiosks; café
//                 tables with umbrellas 2 m off the shopfronts of the cafés, restaurants and takeaways OSM maps along
//                 it (three tables each), and round a café building standing in it (Jimmy's on the Mall).
//   footpaths     elsewhere, two to four tables off the shopfront of each café, restaurant, takeaway, bar or pub OSM
//                 maps with outdoor seating, where the footpath is 4.2 m or more from shopfront to kerb (under an
//                 awning, no umbrella); in the open (a park), round the point OSM maps.
//   pedestrian    the same lighter: a light pole every 25 m and a planter and bench every 30 m down the middle where
//   streets       the free width is 10 m or more (Albert Street's mall end and its block by King George Square).
//   squares       named ones (Reddacliff Place, Town Square, the Cultural Forecourt, King George Square): light
//                 poles every 25 m round the edge, 2.5 m in, where OSM maps fewer than two lamps in it, and planters
//                 and benches 4.5 m in every 50 m where it maps fewer than three benches.
//
// Nothing goes within reach of a tree trunk (the photo survey's and OSM's), a bus stop, a signal post, mapped
// furniture, a building or the carriageway. Placed, not surveyed: the kinds and spacing follow the places as they
// are, not each object.
//
// plaza: [kind, x, y, facing fx, fy, a, b] in local metres (x east, y south). Kinds: 1 kiosk (a length along the
// facing's normal, b depth along the facing), 2 light pole (a height), 3 planter (a size, b 1 round), 4 café table
// with an umbrella (a umbrella colour 0–4, plus 10 for none, b chairs), 5 artwork (a plinth size), 6 bubbler, 7 payphone, 8 stage
// (a length, b depth). beds: garden beds as rings [x, y, ...].
import { areas } from "./osm.mjs";
import { toLocal } from "./area.mjs";
import { pointInRings, ringArea } from "./raster.mjs";

const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

// The ring's oriented box: centre, unit axis of its longer side, length and width (from its longest edge).
function obb(ring) {
  let best = 0, ux = 1, uy = 0;
  const n = ring.length / 2;
  for (let k = 0; k < n; k++) {
    const b = (k + 1) % n, dx = ring[2 * b] - ring[2 * k], dy = ring[2 * b + 1] - ring[2 * k + 1], L = Math.hypot(dx, dy);
    if (L > best) { best = L; ux = dx / L; uy = dy / L; }
  }
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (let k = 0; k < n; k++) {
    const x = ring[2 * k], y = ring[2 * k + 1], a = x * ux + y * uy, b = -x * uy + y * ux;
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  const am = (a0 + a1) / 2, bm = (b0 + b1) / 2;
  return { x: am * ux - bm * uy, y: am * uy + bm * ux, ux, uy, len: a1 - a0, wid: b1 - b0 };
}

export function plazas({ osm, built, W1, H1, kerbXY, inTile, furniture, stops, signals, trees, awnings = [] }) {
  const rnd = mulberry(20261216);
  const plaza = [], beds = [], benches = [];
  const builtAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 || built[j * W1 + i]; };
  // Open paving: inside the tile, not a building, behind any kerb (or far from one).
  const open = (x, y) => inTile(x, y) && !builtAt(x, y) && !(kerbXY(x, y) < 0.4);

  // ---- what is there already, as discs (x, y, r) in 8 m buckets ----
  const D = new Map(), dk = (x, y) => `${Math.floor(x / 8)},${Math.floor(y / 8)}`;
  const take = (x, y, r) => (D.get(dk(x, y)) || D.set(dk(x, y), []).get(dk(x, y))).push([x, y, r]);
  const clear = (x, y, r) => {
    const bi = Math.floor(x / 8), bj = Math.floor(y / 8);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const [px, py, pr] of D.get(`${bi + a},${bj + b}`) || [])
      if (Math.hypot(px - x, py - y) < r + pr) return false;
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (!open(x + Math.cos(a) * r, y + Math.sin(a) * r)) return false; }
    return open(x, y);
  };
  for (const t of trees) take(t[7] ?? t[0], t[8] ?? t[1], 1.4);
  for (const [x, y] of osm.trees.map(ll => toLocal(...ll))) take(x, y, 1.4);
  for (const f of furniture) take(f[0], f[1], 1.1);
  for (const s of stops) take(s[0], s[1], s[4] ? 2.6 : 0.8);
  for (const s of signals) take(s[0], s[1], 0.6);

  const put = (kind, x, y, fx, fy, a = 0, b = 0, r = 0.8) => { plaza.push([kind, r1(x), r1(y), r2(fx), r2(fy), r2(a), r2(b)]); take(x, y, r); };
  const bench = (x, y, ux, uy) => { furniture.push([r1(x), r1(y), r2(ux), r2(uy), 1]); benches.push(1); take(x, y, 1.0); };
  const bin = (x, y, ux, uy) => { furniture.push([r1(x), r1(y), r2(ux), r2(uy), 2]); take(x, y, 0.5); };
  // A planter with a bench along each side (along the line, ±2.3 m), and a bin with one in three.
  const group = (x, y, tx, ty, size, round) => {
    if (!clear(x, y, size * 0.75 + 0.4) || !clear(x + tx * 2.3, y + ty * 2.3, 1.1) || !clear(x - tx * 2.3, y - ty * 2.3, 1.1)) return false;
    put(3, x, y, tx, ty, size, round ? 1 : 0, size * 0.75);
    // A bench faces across the line; its (ux, uy) runs along its seat.
    bench(x + tx * 2.3, y + ty * 2.3, tx, ty); bench(x - tx * 2.3, y - ty * 2.3, tx, ty);
    if (rnd() < 0.33 && clear(x + tx * 3.9, y + ty * 3.9, 0.5)) bin(x + tx * 3.9, y + ty * 3.9, tx, ty);
    return true;
  };

  // ---- the places ----
  const A = areas(osm, t => (t.highway === "pedestrian" && (t.area === "yes" || t.type === "multipolygon")) || t["area:highway"] === "pedestrian" || t.place === "square");
  const places = [];
  for (const a of A) {
    const outer = a.outer.map(r => r.flatMap(ll => toLocal(...ll))), inner = a.inner.map(r => r.flatMap(ll => toLocal(...ll)));
    const area = outer.reduce((s, r) => s + Math.abs(ringArea(r)), 0) - inner.reduce((s, r) => s + Math.abs(ringArea(r)), 0);
    const xs = outer[0].filter((_, i) => i % 2 === 0), ys = outer[0].filter((_, i) => i % 2);
    const cx = xs.reduce((p, q) => p + q) / xs.length, cy = ys.reduce((p, q) => p + q) / ys.length;
    if (area < 1500 || !inTile(cx, cy)) continue;
    places.push({ id: a.id, name: a.tags.name || "", outer, inner, area, mall: a.tags.name === "Queen Street Mall", innerTags: a.id[0] === "r" ? osm.rels.find(r => "r" + r.id === a.id).members.filter(m => m.role === "inner").map(m => osm.ways.get(m.ref)?.tags || {}) : [] });
  }
  const inPlace = (p, x, y) => pointInRings(x, y, p.outer) && !pointInRings(x, y, p.inner);
  const nodesIn = p => { const out = []; for (const [id, t] of osm.nodeTags) { const ll = osm.nodes.get(id); if (!ll) continue; const [x, y] = toLocal(...ll); if (inPlace(p, x, y)) out.push([x, y, t]); } return out; };
  const stats = { kioskOsm: 0, kiosk: 0, light: 0, planter: 0, table: 0, street: 0, streetPlaces: 0, other: 0, beds: 0 };

  const kioskAt = [];   // [x, y] of kiosks on the mall line, OSM's and placed, for spacing
  const infoKiosks = [];   // the visitor information office standing in the open in the mall: a kiosk, turned with the mall
  // OSM inside each place: lamps, artworks, bubblers, payphones (not the underground bus station's).
  for (const p of places) for (const [x, y, t] of nodesIn(p)) {
    if (t.level && +t.level < 0 || t.layer && +t.layer < 0) continue;
    if (!open(x, y)) continue;
    if (t.highway === "street_lamp") { put(2, x, y, 1, 0, 7.5, 0, 0.5); stats.light++; }
    else if (t.tourism === "artwork" && t.artwork_type !== "mural" && t.artwork_type !== "graffiti") { put(5, x, y, 0, 1, 1.4, hash(t.name || x) % 3, 1.2); stats.other++; }
    else if (t.amenity === "drinking_water") { put(6, x, y, 0, 1, 0, 0, 0.4); stats.other++; }
    else if (t.amenity === "telephone") { put(7, x, y, 0, 1, 0, 0, 0.6); stats.other++; }
    else if (p.mall && t.tourism === "information" && t.information === "office") infoKiosks.push([x, y]);
  }

  // ---- the mall and the pedestrian streets: kits down their middle ----
  // The centreline ways: Queen Street's pedestrian ways in the mall, and Albert Street's pedestrian blocks.
  const lines = [];
  for (const w of osm.ways.values()) {
    const t = w.tags; if (t.highway !== "pedestrian" || t.area === "yes") continue;
    if (!/^(Queen Street|Queen Street Mall|Albert Street)$/.test(t.name || "")) continue;
    const pts = w.nds.map(id => osm.nodes.get(id)).filter(Boolean).map(ll => toLocal(...ll));
    if (pts.length > 1) lines.push({ name: t.name, pts, mall: /^Queen/.test(t.name) });
  }
  // Free span across the line at (x, y) with unit normal (nx, ny): out to a building, a kerb or 22 m each side.
  const span = (x, y, nx, ny) => {
    const out = s => { let t = 0; while (t < 22 && open(x + nx * s * (t + 0.5), y + ny * s * (t + 0.5))) t += 0.5; return t; };
    const l = out(-1), r = out(1);
    return { w: l + r, c: (r - l) / 2 };
  };
  // Sample a line every metre: point, tangent, normal, span (centre offset and width), arc length.
  const sample = pts => {
    const S = []; let s0 = 0;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1], [bx, by] = pts[k], L = Math.hypot(bx - ax, by - ay); if (L < 0.01) continue;
      const tx = (bx - ax) / L, ty = (by - ay) / L, nx = -ty, ny = tx;
      for (let u = 0; u < L; u += 1) { const x = ax + tx * u, y = ay + ty * u, sp = span(x, y, nx, ny); S.push({ s: s0 + u, x, y, tx, ty, nx, ny, ...sp }); }
      s0 += L;
    }
    return S;
  };
  // OSM's kiosk footprints and the stage: the mall's untagged inner rings and amenity=stage.
  for (const p of places) if (p.mall) p.inner.forEach((ring, k) => {
    const tags = p.innerTags[k] || {}, b = obb(ring), a = Math.abs(ringArea(ring));
    if (tags.amenity === "stage") { put(8, b.x, b.y, -b.uy, b.ux, b.len, b.wid, Math.max(b.len, b.wid) / 2 + 0.6); stats.other++; }
    else if (!Object.keys(tags).length && a < 60) { put(1, b.x, b.y, -b.uy, b.ux, b.len, b.wid, Math.max(b.len, b.wid) / 2 + 0.8); kioskAt.push([b.x, b.y]); stats.kioskOsm++; }
  });
  for (const ln of lines) {
    const S = sample(ln.pts); if (!S.length) continue;
    const mid = q => [q.x + q.nx * q.c, q.y + q.ny * q.c];
    let side = 1;
    // Light poles every 25 m, at the edge of the middle third, alternating sides.
    for (let s = 12; s < S.length; s += 25) {
      for (let d = 0; d < 6; d++) {
        const q = S[Math.min(S.length - 1, s + d)]; if (q.w < (ln.mall ? 12 : 8)) continue;
        const o = q.c + side * q.w / 6, x = q.x + q.nx * o, y = q.y + q.ny * o;
        if (clear(x, y, 0.6)) { put(2, x, y, q.tx, q.ty, ln.mall ? 7.5 : 6.5, 0, 0.6); stats.light++; side = -side; break; }
      }
    }
    if (ln.mall) {
      for (const [x, y] of infoKiosks) {
        const q = S.reduce((a, b) => Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a);
        if (Math.hypot(q.x - x, q.y - y) > 8 || !clear(x, y, 2.6)) continue;
        put(1, x, y, q.nx, q.ny, 4.6, 3.2, 3.0); kioskAt.push([x, y]); stats.kioskOsm++;
      }
      // Kiosks where none stands within 40 m, 40–60 m apart.
      let next = 20 + rnd() * 20;
      for (let i = 0; i < S.length; i++) {
        const q = S[i]; if (q.s < next) continue;
        const [x, y] = mid(q);
        if (kioskAt.some(k => Math.hypot(k[0] - x, k[1] - y) < 40)) continue;
        if (q.w >= 14 && clear(x, y, 3.0)) {
          put(1, x, y, q.nx, q.ny, 4.2, 2.6, 3.0); kioskAt.push([x, y]); stats.kiosk++;
          next = q.s + 40 + rnd() * 20;
        }
      }
    }
    // Planters and benches between kiosks: every 15 m on the mall, 30 m elsewhere.
    const every = ln.mall ? 15 : 30;
    for (let s = 6; s < S.length; s += every) {
      for (let d = 0; d < 5; d++) {
        const q = S[Math.min(S.length - 1, s + d)]; if (q.w < (ln.mall ? 12 : 10)) continue;
        const [x, y] = mid(q);
        if (group(x, y, q.tx, q.ty, ln.mall ? 1.6 : 1.4, rnd() < 0.3)) { stats.planter++; break; }
      }
    }
  }

  // ---- café tables off the shopfronts on the mall ----
  const EAT = new Set(["cafe", "restaurant", "fast_food", "ice_cream", "bar", "pub"]);
  const mallLines = lines.filter(l => l.mall);
  const nearLine = (x, y) => {           // nearest sample point on the mall's lines, within 25 m
    let best = null, bd = 25;
    for (const l of mallLines) for (let k = 1; k < l.pts.length; k++) {
      const [ax, ay] = l.pts[k - 1], [bx, by] = l.pts[k], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), px = ax + u * dx, py = ay + u * dy, d = Math.hypot(px - x, py - y);
      if (d < bd) { bd = d; const L = Math.sqrt(L2); best = { x: px, y: py, tx: dx / L, ty: dy / L }; }
    }
    return best;
  };
  // Under an awning (footpath.mjs's strips: [h, x0, y0, x1, y1, nx, ny, depth]): no umbrella.
  const underAwning = (x, y) => awnings.some(([, x0, y0, x1, y1, nx, ny, dep]) => {
    const tx = x1 - x0, ty = y1 - y0, L = Math.hypot(tx, ty) || 1, u = ((x - x0) * tx + (y - y0) * ty) / L, v = (x - x0) * nx + (y - y0) * ny;
    return u > -0.5 && u < L + 0.5 && v > -0.5 && v < dep + 0.3;
  });
  const tableRow = (wx, wy, ux, uy, n, colour, out = 2.0) => {
    let k = 0;
    const tx = -uy, ty = ux;
    for (const o of [0, 1.8, -1.8, 3.6, -3.6]) {
      if (k >= n) break;
      const x = wx + ux * out + tx * o, y = wy + uy * out + ty * o;
      if (!clear(x, y, 0.9)) continue;
      put(4, x, y, ux, uy, colour + (underAwning(x, y) ? 10 : 0), 2 + (hash(x * 7 + y) % 3), 0.9); k++; stats.table++;
    }
    return k;
  };
  const OUTSIDE = new Set(["yes", "sidewalk", "pedestrian_zone", "street", "terrace", "patio", "veranda", "garden"]);
  const street = [];                     // places with outdoor seating off the mall, done after the mall's
  for (const [id, t] of osm.nodeTags) {
    if (!EAT.has(t.amenity) || (t.level && +t.level < 0)) continue;
    const ll = osm.nodes.get(id); if (!ll) continue;
    const [x, y] = toLocal(...ll), q = nearLine(x, y);
    if (!q) { if (OUTSIDE.has(t.outdoor_seating) && inTile(x, y)) street.push([x, y, t, id]); continue; }
    if (!builtAt(x, y)) continue;                                   // a kiosk in the open has no shopfront
    // March from the shop toward the line until out of the building: the shopfront.
    let dx = q.x - x, dy = q.y - y; const L = Math.hypot(dx, dy); if (L < 1) continue; dx /= L; dy /= L;
    let m = 0; while (m < L && builtAt(x + dx * m, y + dy * m)) m += 0.25;
    if (m >= L || m > 14) continue;
    tableRow(x + dx * m, y + dy * m, dx, dy, 3, hash(t.name || id) % 5);
  }
  // Off the mall: from the shopfront (the nearest way out of the building the place is mapped in, or the nearest
  // wall when it is mapped on the footpath) out toward the kerb, where the footpath is deep enough for a table and
  // room to walk past it; in the open, round the mapped point.
  const DIRS = Array.from({ length: 24 }, (_, k) => [Math.cos(k * Math.PI / 12), Math.sin(k * Math.PI / 12)]);
  for (const [x, y, t, id] of street) {
    let best = null;
    if (builtAt(x, y)) {
      for (const [dx, dy] of DIRS) { let m = 0; while (m < 14 && builtAt(x + dx * m, y + dy * m)) m += 0.25; if (m < 14 && (!best || m < best[2])) best = [dx, dy, m]; }
      if (!best) continue;
    } else {
      for (const [dx, dy] of DIRS) { let m = 0; while (m < 8 && !builtAt(x - dx * m, y - dy * m)) m += 0.25; if (m < 8 && (!best || m < best[2])) best = [dx, dy, -m]; }
      if (!best) {                                                    // in the open: tables round the point
        let k = 0;
        for (const [ox, oy] of [[0, 0], [2.2, 0], [-2.2, 0], [0, 2.2]]) if (k < 3 && clear(x + ox, y + oy, 0.9)) { put(4, x + ox, y + oy, 0, 1, hash(t.name || id) % 5, 2 + (hash(x + y) % 3), 0.9); k++; stats.street++; }
        if (k) stats.streetPlaces++;
        continue;
      }
    }
    const [ux, uy, m] = best, sx = x + ux * m, sy = y + uy * m;
    let d = 0.3; while (d < 12 && open(sx + ux * d, sy + uy * d) && kerbXY(sx + ux * d, sy + uy * d) > 0.4) d += 0.2;
    if (d < 4.2) continue;
    const k = tableRow(sx, sy, ux, uy, 2 + (hash((t.name || "") + id) % 3), hash(t.name || id) % 5, d >= 7 ? 1.6 : 1.3);
    stats.street += k; stats.table -= k; if (k) stats.streetPlaces++;
  }
  // Round a café building standing in the mall (a building way tagged with its amenity, inside the mall).
  for (const w of osm.ways.values()) {
    const t = w.tags; if (!t.building || !EAT.has(t.amenity)) continue;
    const ring = w.nds.map(id => osm.nodes.get(id)).filter(Boolean).flatMap(ll => toLocal(...ll)), b = obb(ring);
    if (!places.some(p => p.mall && pointInRings(b.x, b.y, p.outer))) continue;
    for (const s of [1, -1]) for (const [ux, uy, half] of [[-b.uy, b.ux, b.wid / 2], [b.ux, b.uy, b.len / 2]]) {
      const wx = b.x + ux * s * half, wy = b.y + uy * s * half;
      tableRow(wx, wy, ux * s, uy * s, Math.max(1, Math.round((half === b.wid / 2 ? b.len : b.wid) / 3.6)), hash(t.name || w.id) % 5);
    }
  }

  // ---- squares: light poles round the edge, planters and benches where OSM maps few benches ----
  for (const p of places) {
    if (p.mall || p.area < 2500 || !p.name) continue;
    const here = nodesIn(p), mapped = here.filter(([, , t]) => t.amenity === "bench").length, lit = here.filter(([, , t]) => t.highway === "street_lamp").length >= 2;
    for (const ring of p.outer) {
      const n = ring.length / 2; let s = 0, nextL = 10, nextP = 30;
      for (let k = 0; k < n; k++) {
        const ax = ring[2 * k], ay = ring[2 * k + 1], bb = (k + 1) % n, bx = ring[2 * bb], by = ring[2 * bb + 1], L = Math.hypot(bx - ax, by - ay);
        if (L < 0.01) continue;
        const tx = (bx - ax) / L, ty = (by - ay) / L;
        for (let u = 0; u < L; u += 1, s += 1) {
          const x = ax + tx * u, y = ay + ty * u;
          let nx = -ty, ny = tx; if (!inPlace(p, x + nx * 3, y + ny * 3)) { nx = -nx; ny = -ny; }
          if (!inPlace(p, x + nx * 3, y + ny * 3)) continue;
          if (!lit && s >= nextL && clear(x + nx * 2.5, y + ny * 2.5, 0.6)) { put(2, x + nx * 2.5, y + ny * 2.5, nx, ny, 6.5, 0, 0.6); stats.light++; nextL = s + 25; }
          if (mapped < 3 && s >= nextP && inPlace(p, x + nx * 6, y + ny * 6) && group(x + nx * 4.5, y + ny * 4.5, tx, ty, 1.4, rnd() < 0.5)) { stats.planter++; nextP = s + 50; }
        }
      }
    }
  }

  // ---- garden beds inside squares (OSM leisure=garden rings within a place) ----
  for (const p of places) p.inner.forEach((ring, k) => {
    if ((p.innerTags[k] || {}).leisure !== "garden" || Math.abs(ringArea(ring)) < 3) return;
    beds.push(ring.map(r1)); stats.beds++;
  });

  for (const p of places) p.count = plaza.filter(q => inPlace(p, q[1], q[2])).length;
  console.log(places.filter(p => p.count).map(p => `${p.name || p.id} ${p.count}`).join(", "));
  console.log(`plazas: ${places.length} places (${places.map(p => p.name || p.id).join(", ")}); kiosks ${stats.kioskOsm} from OSM + ${stats.kiosk} placed, light poles ${stats.light}, planter groups ${stats.planter} (${benches.length} benches), café tables ${stats.table} on the mall and ${stats.street} at ${stats.streetPlaces} places off it, other mapped ${stats.other}, garden beds ${stats.beds}`);
  return { plaza, beds };
}

// Tree pits: where a tree's trunk stands in paving (not lawn, not the carriageway), something at its foot, by the
// place it stands in (the land cover map's places, as the ground's paving reads them: tools/cbd/landcover.mjs):
//   a street's footpath   a cast-iron grate 1.2 m square, squared to the kerb (narrower where the footpath is);
//   a square              a grate 1.8 m square, squared to the square's paving;
//   a mall                a raised bed 2.2–3.2 m square (wider under bigger crowns) with a granite edge you can
//                         sit on, squared to the mall;
//   park paving           a round raised bed with a sandstone edge, wider under bigger crowns; on a path, a round
//                         grate.
// The trees are the ones the page draws (props.js): the photo survey's crowns at their trunks, and OSM's trees
// where no crown was found within about 5 m. Placed by rule, not surveyed.
// grates: [kind, x, y, bearing, size, crown radius] in local metres; kind 1 square grate, 2 square raised bed,
// 3 round raised bed, 4 round grate; bearing the pit's axis in whole degrees (atan2 of y over x); size its side or
// diameter.
export function treePits({ trees, osmTrees, cover, W1, H1, built, kerbXY, toRoad, water, inTile }) {
  const at = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= W1 || j >= H1 ? -1 : j * W1 + i; };
  const lawnD = (x, y) => { const q = at(x, y); return q < 0 ? -2 : cover.r[q] / 255 * 4 - 2; };
  const code = (x, y) => { const q = at(x, y); return q < 0 ? 0 : cover.r[q] >= 230 ? cover.g[q] : cover.g[q] === 8 ? 254 : 0; };
  const placeAt = (x, y) => Math.max(code(x, y), code(x + 1.6, y), code(x - 1.6, y), code(x, y + 1.6), code(x, y - 1.6));
  const bad = (x, y) => { const q = at(x, y); return q < 0 || built[q] || water[q] || !(kerbXY(x, y) >= 0.15); };
  const list = [];
  // The page's trees: survey crowns at their trunks, OSM's where no crown is in the 5 m squares round them.
  const near = new Set(trees.map(t => `${Math.round(t[0] / 5)},${Math.round(t[1] / 5)}`));
  const covered = (x, y) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (near.has(`${Math.round(x / 5) + a},${Math.round(y / 5) + b}`)) return true; return false; };
  const trunks = trees.map(t => [t[7] ?? t[0], t[8] ?? t[1], t[2]]).concat(osmTrees.filter(([x, y]) => !covered(x, y)).map(([x, y]) => [x, y, 3]));
  const stats = { 1: 0, 2: 0, 3: 0, 4: 0, lawn: 0, road: 0, squeezed: 0 };
  // Pits already laid, in 6 m buckets.
  const P = new Map(), pk = (x, y) => `${Math.floor(x / 6)},${Math.floor(y / 6)}`;
  const nearPits = (x, y) => { const out = []; const bi = Math.floor(x / 6), bj = Math.floor(y / 6); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) out.push(...(P.get(`${bi + a},${bj + b}`) || [])); return out; };
  for (const [x, y, R] of trunks) {
    if (!inTile(x, y) || bad(x, y)) { stats.road++; continue; }
    if (lawnD(x, y) < 0.8) { stats.lawn++; continue; }
    const c = placeAt(x, y), style = c >> 6, path = style === 3 && (c & 63) >= 60;
    let kind, size, ux = 1, uy = 0;
    if (style === 1) { kind = 2; size = Math.max(2.2, Math.min(3.2, 0.2 * R + 1.6)); }
    else if (style === 2) { kind = 1; size = 1.8; }
    else if (style === 3) { kind = path ? 4 : 3; size = path ? 1.4 : Math.max(2.4, Math.min(4.4, 0.6 * R + 1.6)); }
    else { kind = 1; size = kerbXY(x, y) < 12 ? 1.2 : 1.5; }
    if (style) { const a = (c & 63) * Math.PI / 60; ux = Math.cos(a); uy = Math.sin(a); }
    else { const u = toRoad(x, y); if (u) { ux = -u[1]; uy = u[0]; } }
    // Fit: every corner (or point round the rim) on open paving; shrink to 0.8 m, else none.
    const fits = s => { const h = s / 2; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, r = kind >= 3 ? h : h * (k % 2 ? Math.SQRT2 : 1); const cx = Math.cos(a), cy = Math.sin(a); const px = x + (cx * ux - cy * uy) * r, py = y + (cx * uy + cy * ux) * r; if (bad(px, py) || lawnD(px, py) < -0.3) return false; } return true; };
    let s = size; while (s >= 0.8 && !fits(s)) s *= 0.88;
    if (s < 0.8) { stats.road++; continue; }
    // Not over another pit: a trunk inside one shares it; one close by takes a smaller pit, if it can.
    let ok = true;
    for (const o of nearPits(x, y)) {
      const d = Math.hypot(o[1] - x, o[2] - y);
      if (d < o[4] / 2) { ok = false; break; }
      if (d < (o[4] + s) / 2) { s = 2 * d - o[4]; if (s < 0.8) { ok = false; break; } }
    }
    if (!ok) continue;
    if (s < size) stats.squeezed++;
    if (kind === 2 && s < 1.6) kind = 1;              // too tight for a bed: a grate
    if (kind === 3 && s < 1.6) kind = 4;
    const g = [kind, r1(x), r1(y), Math.round(((Math.atan2(uy, ux) * 180 / Math.PI) % 180 + 180) % 180), r1(s), r1(R)];
    list.push(g); stats[kind]++;
    (P.get(pk(x, y)) || P.set(pk(x, y), []).get(pk(x, y))).push(g);
  }
  console.log(`tree pits: ${list.length} (square grates ${stats[1]}, mall beds ${stats[2]}, round beds ${stats[3]}, round grates ${stats[4]}; ${stats.squeezed} narrowed to fit), ${stats.lawn} trunks on lawn, ${stats.road} with no room`);
  return list;
}
