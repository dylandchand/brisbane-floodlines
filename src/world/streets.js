// CBD street furniture (features.json from tools/cbd/build.mjs: roads with their junctions and stop lines,
// crossings; kerbmarks.json from tools/cbd/streets.mjs: Council's kerbside markings): lane and centre lines that
// stop short of junctions, stop lines where OSM maps signals, crossings as zebras or, at signals, two parallel
// lines, yellow no-stopping and zone lines along the kerb, parallel parking bays, and traffic: cars and buses
// keeping left, queued back from the stop lines, and cars parked in the bays. All decorative; the model never
// sees them. What a flood does to the cars is in vehicles.js; traffic.js sets the lane traffic moving.
import * as THREE from "three/webgpu";
import { S, KIND } from "../sim/solver.js";
import { W, groundAt, cellAt, rng, pickFrom } from "./layout.js";
import { standAt, kerbAt } from "./kerb.js";
import { city } from "./city.js";
import { MIRROR_SKIP } from "../render/engine.js";
import { vehiclePieces } from "./vehicles.js";
import { initTraffic } from "./traffic.js";
import { bridgeRoads } from "./bridges.js";
import { streetPaint, laneArt } from "./roadpaint.js";
import { buildLaneArt } from "./fishlane.js";
import { wearInput } from "./wearmaps.js";
import { releaseLater } from "../render/release.js";
import { whole } from "./pace.js";

let group = null, paint = [], paintOn = true;
// Painted markings show only with the map colours; the aerial photo has the real ones.
export function setStreetPaint(on) { paintOn = on; for (const m of paint) m.visible = on; }
const LINE = 0.15, DASH = 3, GAP = 6;            // m: Australian urban lane lines, 3 m dashes and 6 m gaps
const BAR = 0.3;                                 // m: stop lines and the lines of a crossing at signals
const KERB_LINE = 0.12;                          // m: yellow kerbside lines
const BAY = 6;                                   // m: parallel parking bay length
const END = 9;                                   // m: with no stop line, a queue starts this far from the way's end

// Points along a polyline (flat x, y list, local metres) every `step` m from `from` to `len - to`, with the
// unit direction there: f(x, y, dx, dy, s).
function walk(p, step, f, from = 0, to = 0) {
  let len = 0;
  for (let k = 2; k < p.length; k += 2) len += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
  let s = from, k = 2, at = 0;
  while (s <= len - to && k < p.length) {
    const sl = Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
    if (s > at + sl) { at += sl; k += 2; continue; }
    const u = sl ? (s - at) / sl : 0, dx = (p[k] - p[k - 2]) / (sl || 1), dy = (p[k + 1] - p[k - 1]) / (sl || 1);
    f(p[k - 2] + u * (p[k] - p[k - 2]), p[k - 1] + u * (p[k + 1] - p[k - 1]), dx, dy, s);
    s += typeof step === "function" ? step() : step;
  }
  return len;
}

export const buildStreets = (...a) => whole(streetPieces(...a));
export function* streetPieces(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  paint = [];
  const F = city.data?.features;
  if (S.scene !== "cbd" || !F?.roads) return;
  wearInput(F.roads, city.data.buildings, city.data.meta.width);
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  // On the carriageway: within its kerb-to-kerb half width (rd.k, as in streets.webp) of a centreline, less
  // 0.5 m for the channel, and not over the river or a building. Older features.json (no rd.k): road cells.
  const BK = 20, bx = Math.ceil(width / BK), buckets = new Map();
  for (const rd of F.roads) if (rd.k) for (let k = 0; k + 3 < rd.p.length; k += 2) { yield;
    const hw = rd.k / 2, x0 = Math.min(rd.p[k], rd.p[k + 2]) - hw, x1 = Math.max(rd.p[k], rd.p[k + 2]) + hw;
    const y0 = Math.min(rd.p[k + 1], rd.p[k + 3]) - hw, y1 = Math.max(rd.p[k + 1], rd.p[k + 3]) + hw;
    for (let j = Math.floor(y0 / BK); j <= Math.floor(y1 / BK); j++) for (let i = Math.floor(x0 / BK); i <= Math.floor(x1 / BK); i++) {
      const key = j * bx + i; if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(rd.p[k], rd.p[k + 1], rd.p[k + 2], rd.p[k + 3], hw);
    }
  }
  const onRoad = (x, z) => {
    const c = cellAt(x, z);
    if (c < 0 || S.kind[c] === KIND.CHANNEL || S.kind[c] === KIND.BUILDING) return false;
    if (!buckets.size) return S.kind[c] === KIND.ROAD;
    const lx = x + ox, ly = z + oz, list = buckets.get(Math.floor(ly / BK) * bx + Math.floor(lx / BK));
    if (list) for (let k = 0; k < list.length; k += 5) {
      const ax = list[k], ay = list[k + 1], dx = list[k + 2] - ax, dy = list[k + 3] - ay, L2 = dx * dx + dy * dy || 1e-9;
      const t = Math.max(0, Math.min(1, ((lx - ax) * dx + (ly - ay) * dy) / L2));
      if (Math.hypot(ax + t * dx - lx, ay + t * dy - ly) < list[k + 4] - 0.5) return true;
    }
    return false;
  };
  const r = rng(90210);

  // ---------- paint: quads lying on the ground ----------
  const pos = [], ypos = [], pads = [];
  const quad = (x, z, dx, dz, len, wid, out = pos) => {    // centred at (x, z), long axis (dx, dz)
    const nx = -dz * wid / 2, nz = dx * wid / 2, ax = dx * len / 2, az = dz * len / 2;
    const c = [[x - ax - nx, z - az - nz], [x + ax - nx, z + az - nz], [x + ax + nx, z + az + nz], [x - ax + nx, z - az + nz]];
    if (Math.abs(x) > ox - 0.5 || Math.abs(z) > oz - 0.5) return;                                  // past the model's edge: nothing to lie on
    const y = c.map(([px, pz]) => standAt(px, pz) + 0.05);
    if (Math.max(...y) - Math.min(...y) > 0.25 + 0.5 * Math.max(len, wid)) return;                    // over the edge of a wall: paint doesn't climb it
    out.push(c[0][0], y[0], c[0][1], c[2][0], y[2], c[2][1], c[1][0], y[1], c[1][1], c[0][0], y[0], c[0][1], c[3][0], y[3], c[3][1], c[2][0], y[2], c[2][1]);
  };
  // A line across the road from offset a to b (along the normal), as 1 m pieces kept to the carriageway.
  const across = (x, z, dx, dz, a, b, wid) => {
    for (let t = a; t < b - 0.05; t += 1) {
      const e = Math.min(b, t + 1), m = (t + e) / 2, px = x - dz * m, pz = z + dx * m;
      if (onRoad(px, pz)) quad(px, pz, -dz, dx, e - t, wid);
    }
  };
  // Lanes sit in the travel width (rd.t), centred between the kerbs (rd.k); see tools/cbd/roads.mjs. Traffic keeps
  // left: with x east and z south, the normal (−dy, dx) points to the right of the way's direction, so the lanes at
  // negative offsets run with the way and the rest (two-way roads) against it; `f` lanes run with it.
  const widthOf = rd => rd.t ?? rd.w + Math.max(0, rd.l - 2) * 3;
  const fwdOf = rd => rd.o ? rd.l : rd.f ?? rd.l / 2;
  const inCut = (rd, s, pad = 0) => { if (rd.j) for (let k = 0; k < rd.j.length; k += 2) if (Math.abs(s - rd.j[k]) < rd.j[k + 1] + pad) return true; return false; };
  // Crossing points, bucketed, so stop lines step back from them and traffic keeps off them.
  const XB = new Map(), NONE = [], xkey = (x, z) => Math.floor(x / 20) * 65536 + Math.floor(z / 20);
  yield; for (const c of F.crossings) if (c.length === 6) { const k = xkey(c[0] - ox, c[1] - oz); if (!XB.has(k)) XB.set(k, []); XB.get(k).push(c); }
  const crossingNear = (x, z, rad) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of XB.get(xkey(x, z) + i * 65536 + j) || NONE)
      if ((c[0] - ox - x) ** 2 + (c[1] - oz - z) ** 2 < rad * rad) return c;
    return null;
  };
  // Whether a point lies on a crossing's band (within 2.6 m of it along the road, inside its kerbs): lane lines stop there.
  const onCrossing = (x, z) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of XB.get(xkey(x, z) + i * 65536 + j) || NONE) {
      const ex = x - (c[0] - ox), ez = z - (c[1] - oz);
      if (Math.abs(ex * c[2] + ez * c[3]) < 2.6 && Math.abs(-ex * c[3] + ez * c[2]) < c[4] / 2) return true;
    }
    return false;
  };
  // The point and unit direction at arc length s along a way, as world x, z.
  const at = (p, s) => { let r = null; walk(p, 1e9, (x, y, dx, dy) => { r = [x - ox, y - oz, dx, dy]; }, s, 0); return r; };
  // A triangle lying on the ground, wound to face up.
  const tri = (a, b, c) => {
    if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) [b, c] = [c, b];
    for (const q of [a, b, c]) pos.push(q[0], standAt(q[0], q[1]) + 0.05, q[1]);
  };
  // Turn arrows (footpath.json turns, from OSM turn:lanes): painted in each marked lane 3 m back from the stop line
  // (or from the junction the way ends at) and again 30 m before that, about 5 m long. In the lane's own frame,
  // a along the travel and b to its right: a stem, a head straight on for through, a branch at 45° for a turn.
  const turnsOf = new Map(); for (const [ri, dir, ...bits] of city.data?.footpath?.turns || []) (turnsOf.get(ri) || turnsOf.set(ri, []).get(ri)).push([dir, bits]);
  const arrow = (x, z, tx, tz, bits, sc) => {
    const rx = -tz, rz = tx, P = (a, b) => [x + (tx * a + rx * b) * sc, z + (tz * a + rz * b) * sc];
    const bar = (a0, b0, a1, b1) => { const [x0, z0] = P(a0, b0), [x1, z1] = P(a1, b1), L = Math.hypot(x1 - x0, z1 - z0); quad((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / L, (z1 - z0) / L, L, 0.16 * sc); };
    const thru = bits & 2, top = thru ? 1.0 : 0.05;
    bar(-2.5, 0, top, 0);
    if (thru) tri(P(1.0, -0.33), P(1.0, 0.33), P(2.5, 0));
    for (const [bit, sg] of [[1, -1], [4, 1]]) if (bits & bit) {
      const a0 = thru ? -0.5 : 0, c = Math.SQRT1_2, a1 = a0 + 0.6 * c, b1 = sg * 0.6 * c;
      bar(a0, 0, a1, b1);
      const ha = a1 + 0.85 * c, hb = b1 + sg * 0.85 * c, pa = 0.3 * c, pb = -sg * 0.3 * c;   // head: base across the branch
      tri(P(a1 - pa, b1 - pb), P(a1 + pa, b1 + pb), P(ha, hb));
    }
  };
  for (const rd of F.roads) { yield;
    if (rd.c === "service" || rd.l < 2 && !rd.o) continue;
    const wc = widthOf(rd), lw = wc / rd.l, f = fwdOf(rd);
    for (let k = 1; k < rd.l; k++) {
      const off = -wc / 2 + k * lw, centre = !rd.o && k === f;
      walk(rd.p, centre ? 2 : DASH + GAP, (x, y, dx, dy, s) => {
        if (inCut(rd, s) || inCut(rd, s + (centre ? 2 : DASH))) return;
        const wx = x - ox - dy * off, wz = y - oz + dx * off, L = centre ? 2 : DASH;
        if (!onRoad(wx, wz) || onCrossing(wx, wz) || onCrossing(wx + dx * L, wz + dy * L)) return;
        if (centre) for (const d of [-0.18, 0.18]) quad(wx - dy * d, wz + dx * d, dx, dy, 2.05, LINE);   // double centre line
        else quad(wx + dx * DASH / 2, wz + dy * DASH / 2, dx, dy, DASH, LINE);
      });
    }
    // Stop lines across the lanes a signal faces, 2.5 m back from a crossing there.
    if (rd.sl) for (let k = 0; k < rd.sl.length; k += 2) {
      const q = at(rd.p, rd.sl[k]); if (!q) continue;
      let [x, z, dx, dz] = q;
      const dir = rd.sl[k + 1], [a, b] = rd.o ? [-wc / 2, wc / 2] : dir > 0 ? [-wc / 2, -wc / 2 + f * lw] : [-wc / 2 + f * lw, wc / 2];
      const c = crossingNear(x, z, 3.5);
      if (c) { const t = (c[0] - ox - x) * dx * dir + (c[1] - oz - z) * dz * dir; x += dx * dir * (t - 2.5); z += dz * dir * (t - 2.5); }
      across(x, z, dx, dz, a, b, BAR);
    }
    for (const [dir, bits] of turnsOf.get(F.roads.indexOf(rd)) || []) {
      const len = walk(rd.p, 1e9, () => {}), end = dir > 0 ? len : 0;
      // Where the approach ends: its stop line, else the near side of the junction at the end, else the end.
      let b = end - dir * 3;
      const stops = []; if (rd.sl) for (let k = 0; k < rd.sl.length; k += 2) if (rd.sl[k + 1] === dir) stops.push(rd.sl[k]);
      if (stops.length) b = dir > 0 ? Math.max(...stops) : Math.min(...stops);
      else if (rd.j) for (let k = 0; k < rd.j.length; k += 2) if (Math.abs(rd.j[k] - end) < rd.j[k + 1] + 1) b = rd.j[k] - dir * rd.j[k + 1];
      for (const back of [5.5, 35.5]) {
        const s0 = b - dir * back;
        if (s0 < 4 || s0 > len - 4 || inCut(rd, s0, 3)) continue;
        const q = at(rd.p, s0); if (!q) continue;
        const [x, z, dx, dz] = q, tx = dx * dir, tz = dz * dir;
        bits.forEach((bt, i) => {
          if (!(bt & 7)) return;
          const k = dir > 0 ? i : rd.l - 1 - i, off = -wc / 2 + (k + 0.5) * lw, cx = x - dz * off, cz = z + dx * off;
          if (!onRoad(cx, cz) || onCrossing(cx, cz) || onCrossing(cx + tx * 3, cz + tz * 3) || onCrossing(cx - tx * 3, cz - tz * 3)) return;
          arrow(cx, cz, tx, tz, bt, Math.min(1, lw / 3.2));
        });
      }
    }
  }
  // Crossings: zebra bars 0.6 m wide every 1.2 m, 3 m long along the road; at signals two lines 3 m apart.
  for (const c of F.crossings) { yield;
    if (c.length !== 6) continue;
    const [lx, ly, dx, dz, k, kind] = c, x = lx - ox, z = ly - oz, h = k / 2 - 0.5;
    if (kind === 1) { for (let t = -h + 0.3; t <= h - 0.3; t += 1.2) { const px = x - dz * t, pz = z + dx * t; if (onRoad(px, pz)) quad(px, pz, dx, dz, 3, 0.6); } }
    else for (const d of [-1.5, 1.5]) across(x + dx * d, z + dz * d, dx, dz, -h, h, BAR);
  }
  // Council's kerbside markings: yellow lines 0.3 m off the kerb; parallel parking bays as T marks every 6 m,
  // the bar 2.2 m out. Polylines run with the road to their right (normal (−dy, dx)).
  const K = city.data?.kerbmarks, bays = [];
  if (K) {
    // (Council's lines are chords a few metres long: each metre is moved onto the kerb as drawn, 0.3 m out in the channel, or
    // round a corner they ran straight across it.)
    const onKerb = (x, z) => {
      for (let it = 0; it < 2; it++) {
        const d = kerbAt(x, z); if (d === null) return [x, z];
        const gx = (kerbAt(x + 0.4, z) - d) / 0.4, gz = (kerbAt(x, z + 0.4) - d) / 0.4, g2 = gx * gx + gz * gz, e = Math.max(-0.8, Math.min(0.8, d + 0.3));
        if (g2 < 0.25) return [x, z];
        x -= gx / g2 * e; z -= gz / g2 * e;
      }
      return [x, z];
    };
    for (const p of K.y) {
      let last = null; const end = (x, z) => {
        const q = onKerb(x, z);
        if (last) { const dx = q[0] - last[0], dz = q[1] - last[1], L = Math.hypot(dx, dz); if (L > 0.05 && L < 2.5) quad((q[0] + last[0]) / 2, (q[1] + last[1]) / 2, dx / L, dz / L, L + 0.04, KERB_LINE, ypos); }
        last = q;
      };
      walk(p, 1, (x, y) => end(x - ox, y - oz)); end(p[p.length - 2] - ox, p[p.length - 1] - oz);
    }
    for (const p of K.bays) {
      const len = walk(p, BAY, (x, y, dx, dy) => {
        const wx = x - ox, wz = y - oz, nx = -dy, nz = dx;
        quad(wx + nx * 1.85, wz + nz * 1.85, nx, nz, 0.7, LINE);
        quad(wx + nx * 2.2, wz + nz * 2.2, dx, dy, 0.9, LINE);
      });
      if (len > BAY) walk(p, BAY, (x, y, dx, dy) => bays.push([x - ox - dy * 1.1, y - oz + dx * 1.1, dx, dy]), BAY / 2, BAY / 2);
    }
  }
  // Tactile pads at kerb ramps (footpath.json, OSM kerb=lowered or flush): 1.2 m along the kerb, 0.6 m deep,
  // just behind it, yellow as Brisbane lays them.
  yield; for (const [lx, ly, ux, uy, tactile] of city.data?.footpath?.ramps || []) if (tactile) quad(lx - ox - ux * 0.15, ly - oz - uy * 0.15, -uy, ux, 1.2, 0.6, pads);
  // One mesh for it all: white, yellow, and the pads with their own place on the pad in metres, for the studs (roadpaint.js).
  const nw = pos.length / 3, ny = ypos.length / 3, np = pads.length / 3, n = nw + ny + np;
  if (n) {
    const at = new Float32Array(n * 3), col = new Uint8Array(n * 4), uv = new Float32Array(n * 2), dye = (k0, k1, c, w) => { for (let k = k0; k < k1; k++) { col[4 * k] = c[0]; col[4 * k + 1] = c[1]; col[4 * k + 2] = c[2]; col[4 * k + 3] = w; } };
    for (let k = 0; k < pos.length; k++) at[k] = pos[k];
    for (let k = 0; k < ypos.length; k++) at[3 * nw + k] = ypos[k];
    for (let k = 0; k < pads.length; k++) at[3 * (nw + ny) + k] = pads[k];
    const linear = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b].map(v => Math.round(v * 255)); };
    dye(0, nw, linear(0xdedbd0), 0); dye(nw, nw + ny, linear(0xe0b52c), 0); dye(nw + ny, n, linear(0xe3b428), 255);
    for (let k = 0; k < np; k++) uv.set([[0, 0], [1.2, 0.6], [1.2, 0], [0, 0], [0, 0.6], [1.2, 0.6]][k % 6], 2 * (nw + ny + k));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(at, 3));
    g.computeVertexNormals();
    g.setAttribute("color", new THREE.BufferAttribute(col, 4, true)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    const mesh = new THREE.Mesh(g, streetPaint());
    mesh.receiveShadow = true; mesh.visible = paintOn; mesh.name = "street paint"; mesh.layers.set(MIRROR_SKIP);
    paint.push(mesh); group.add(mesh);
    releaseLater(g);
  }
  yield; { const lane = buildLaneArt(group, laneArt()); if (lane) { lane.visible = paintOn; paint.push(lane); } }

  // ---------- traffic: cars and buses in the lanes ----------
  const CARS = ["#f2f2ee", "#f2f2ee", "#e9e9e4", "#c9ccce", "#a7abae", "#8d9194", "#2b2e31", "#1f2226", "#a32a2a", "#2d4f86", "#3f5f4a", "#e8e2d2"].map(c => new THREE.Color(c));
  const BUSY = { motorway: 0.5, trunk: 0.55, primary: 0.5, secondary: 0.4, tertiary: 0.3, unclassified: 0.2, residential: 0.15, living_street: 0.1, busway: 0.12, service: 0.08 };
  const cars = [];   // [x, z, heading, kind (0 car, 1 ute, 2 bus), colour, parked, lane: [way, direction, lane, s] if moving]
  const grid = new Map(), key = (x, z) => Math.floor(x / 20) * 65536 + Math.floor(z / 20);
  const near = (x, z, rad) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [tx, tz, tr] of grid.get((Math.floor(x / 20) + i) * 65536 + Math.floor(z / 20) + j) || NONE)
      if ((tx - x) ** 2 + (tz - z) ** 2 < (tr + rad) ** 2) return true;
    return false;
  };
  const place = (x, z, h, kind, col, parked = false, move = null) => {
    const rad = kind === 2 ? 6 : 2.6;
    if (!onRoad(x, z) || near(x, z, rad)) return false;
    const k = key(x, z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([x, z, rad]);
    cars.push([x, z, h, kind, col, parked, move]);
    return true;
  };
  // Parked in Council's parallel parking bays, about half of them taken, facing the way the kerb lane runs.
  const free = [];
  yield; for (const [x, z, dx, dz] of bays) if (r() < 0.55) place(x, z, Math.atan2(dx, dz), r() < 0.12 ? 1 : 0, pickFrom(r, CARS), true); else free.push([x, z, dx, dz]);
  // … and most of the rest: in photographs of the city's streets a kerb one may park at is lined with cars. (Draws of its own.)
  const more = rng(5113); for (const [x, z, dx, dz] of free) if (more() < 0.6) place(x, z, Math.atan2(dx, dz), more() < 0.12 ? 1 : 0, pickFrom(more, CARS), true);
  // Road bridges carry the traffic on over their decks (bridges.js measures the deck's top along each).
  const decks = []; F.bridges.forEach((b, i) => { const d = bridgeRoads[i]; if (d) decks.push({ ...b, p: d.p, y: d.y }); });
  yield; initTraffic(F.roads, city.data?.footpath?.slines, ox, oz, widthOf, fwdOf, decks, city.data?.footpath?.turns);
  for (let ri = 0; ri < F.roads.length; ri++, yield) {
    const rd = F.roads[ri], busy = BUSY[rd.c] ?? 0.1, wc = widthOf(rd), lw = wc / rd.l, f = fwdOf(rd);
    const len = walk(rd.p, 1e9, () => {});
    const ok = s => s > 3 && s < len - 3 && !inCut(rd, s, 2.5);
    for (let k = 0; k < rd.l; k++) {
      const off = -wc / 2 + (k + 0.5) * lw, back = !rd.o && k >= f;   // two-way: the lanes right of the way run against it
      const dir = back ? -1 : 1, head = (dx, dy) => Math.atan2(dx * dir, dy * dir);
      const put = (s, kind) => walk(rd.p, 1e9, (x, y, dx, dy) => {
        const wx = x - ox - dy * off, wz = y - oz + dx * off;
        if (!crossingNear(wx, wz, 4.5)) place(wx, wz, head(dx, dy), kind, kind === 2 ? null : pickFrom(r, CARS), false, [ri, dir, k, s]);
      }, s, 0);
      // A queue back from a stop line this lane faces, else from the end of the way it drives toward.
      const stops = []; if (rd.sl) for (let q = 0; q < rd.sl.length; q += 2) if (rd.sl[q + 1] === dir) stops.push(rd.sl[q]);
      const from = stops.length ? stops[Math.floor(r() * stops.length)] - dir * 3.5 : back ? END : len - END;
      const queue = r() < busy * 1.4 ? Math.floor(r() * 6 * busy + 1) : 0;
      for (let q = 0; q < queue; q++) {
        const s = from - dir * q * 6.5;
        if (!ok(s)) break;
        put(s, r() < 0.15 ? 1 : 0);
      }
      walk(rd.p, () => 14 + r() * 50 / busy, (x, y, dx, dy, s) => {
        if (r() > busy * 1.6 || !ok(s)) return;
        const bus = (rd.c === "busway" || rd.c === "primary") && r() < 0.12;
        put(s, bus ? 2 : r() < 0.15 ? 1 : 0);
      }, END + r() * 10, END);
    }
  }
  group.add(...yield* vehiclePieces(cars));
  scene.add(group);
}
