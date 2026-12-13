// CBD street furniture (features.json from tools/cbd/build.mjs: roads with their junctions and stop lines,
// crossings; kerbmarks.json from tools/cbd/streets.mjs: Council's kerbside markings): lane and centre lines that
// stop short of junctions, stop lines where OSM maps signals, crossings as zebras or, at signals, two parallel
// lines, yellow no-stopping and zone lines along the kerb, parallel parking bays, and traffic: cars and buses
// keeping left, queued back from the stop lines, and cars parked in the bays. All decorative; the model never
// sees them. Parked traffic stays put in a flood, so the water rising round the cars shows its depth.
import * as THREE from "three/webgpu";
import { S, KIND } from "../sim/solver.js";
import { W, groundAt, cellAt, rng, pickFrom } from "./layout.js";
import { standAt } from "./kerb.js";
import { city } from "./city.js";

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

export function buildStreets(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  paint = [];
  const F = city.data?.features;
  if (S.scene !== "cbd" || !F?.roads) return;
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  // On the carriageway: within its kerb-to-kerb half width (rd.k, as in streets.webp) of a centreline, less
  // 0.5 m for the channel, and not over the river or a building. Older features.json (no rd.k): road cells.
  const BK = 20, bx = Math.ceil(width / BK), buckets = new Map();
  for (const rd of F.roads) if (rd.k) for (let k = 0; k + 3 < rd.p.length; k += 2) {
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
  const pos = [], ypos = [];
  const quad = (x, z, dx, dz, len, wid, out = pos) => {    // centred at (x, z), long axis (dx, dz)
    const nx = -dz * wid / 2, nz = dx * wid / 2, ax = dx * len / 2, az = dz * len / 2;
    const c = [[x - ax - nx, z - az - nz], [x + ax - nx, z + az - nz], [x + ax + nx, z + az + nz], [x - ax + nx, z - az + nz]];
    const y = c.map(([px, pz]) => standAt(px, pz) + 0.05);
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
  const XB = new Map(), xkey = (x, z) => `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
  for (const c of F.crossings) if (c.length === 6) { const k = xkey(c[0] - ox, c[1] - oz); if (!XB.has(k)) XB.set(k, []); XB.get(k).push(c); }
  const crossingNear = (x, z, rad) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of XB.get(`${Math.floor(x / 20) + i},${Math.floor(z / 20) + j}`) || [])
      if ((c[0] - ox - x) ** 2 + (c[1] - oz - z) ** 2 < rad * rad) return c;
    return null;
  };
  // Whether a point lies on a crossing's band (within 2.6 m of it along the road, inside its kerbs): lane lines stop there.
  const onCrossing = (x, z) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of XB.get(`${Math.floor(x / 20) + i},${Math.floor(z / 20) + j}`) || []) {
      const ex = x - (c[0] - ox), ez = z - (c[1] - oz);
      if (Math.abs(ex * c[2] + ez * c[3]) < 2.6 && Math.abs(-ex * c[3] + ez * c[2]) < c[4] / 2) return true;
    }
    return false;
  };
  // The point and unit direction at arc length s along a way, as world x, z.
  const at = (p, s) => { let r = null; walk(p, 1e9, (x, y, dx, dy) => { r = [x - ox, y - oz, dx, dy]; }, s, 0); return r; };
  for (const rd of F.roads) {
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
  }
  // Crossings: zebra bars 0.6 m wide every 1.2 m, 3 m long along the road; at signals two lines 3 m apart.
  for (const c of F.crossings) {
    if (c.length !== 6) continue;
    const [lx, ly, dx, dz, k, kind] = c, x = lx - ox, z = ly - oz, h = k / 2 - 0.5;
    if (kind === 1) { for (let t = -h + 0.3; t <= h - 0.3; t += 1.2) { const px = x - dz * t, pz = z + dx * t; if (onRoad(px, pz)) quad(px, pz, dx, dz, 3, 0.6); } }
    else for (const d of [-1.5, 1.5]) across(x + dx * d, z + dz * d, dx, dz, -h, h, BAR);
  }
  // Council's kerbside markings: yellow lines 0.3 m off the kerb; parallel parking bays as T marks every 6 m,
  // the bar 2.2 m out. Polylines run with the road to their right (normal (−dy, dx)).
  const K = city.data?.kerbmarks, bays = [];
  if (K) {
    for (const p of K.y) walk(p, 1, (x, y, dx, dy) => quad(x - ox + dx * 0.5, y - oz + dy * 0.5, dx, dy, 1.02, KERB_LINE, ypos));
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
  for (const [lx, ly, ux, uy, tactile] of city.data?.footpath?.ramps || []) if (tactile) quad(lx - ox - ux * 0.15, ly - oz - uy * 0.15, -uy, ux, 1.2, 0.6, ypos);
  const paintMesh = (list, color) => {
    if (!list.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(list, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardNodeMaterial({ color, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true; mesh.visible = paintOn;
    paint.push(mesh); group.add(mesh);
  };
  paintMesh(pos, 0xe9e6dc);
  paintMesh(ypos, 0xe0b52c);

  // ---------- traffic: cars and buses in the lanes ----------
  const CARS = ["#f2f2ee", "#f2f2ee", "#e9e9e4", "#c9ccce", "#a7abae", "#8d9194", "#2b2e31", "#1f2226", "#a32a2a", "#2d4f86", "#3f5f4a", "#e8e2d2"].map(c => new THREE.Color(c));
  const BUSY = { motorway: 0.5, trunk: 0.55, primary: 0.5, secondary: 0.4, tertiary: 0.3, unclassified: 0.2, residential: 0.15, living_street: 0.1, busway: 0.12, service: 0.08 };
  const cars = [];   // [x, z, heading, kind (0 car, 1 ute, 2 bus), colour]
  const grid = new Map(), key = (x, z) => `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
  const near = (x, z, rad) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [tx, tz, tr] of grid.get(`${Math.floor(x / 20) + i},${Math.floor(z / 20) + j}`) || [])
      if ((tx - x) ** 2 + (tz - z) ** 2 < (tr + rad) ** 2) return true;
    return false;
  };
  const place = (x, z, h, kind, col) => {
    const rad = kind === 2 ? 6 : 2.6;
    if (!onRoad(x, z) || near(x, z, rad)) return false;
    const k = key(x, z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push([x, z, rad]);
    cars.push([x, z, h, kind, col]);
    return true;
  };
  // Parked in Council's parallel parking bays, about half of them taken, facing the way the kerb lane runs.
  for (const [x, z, dx, dz] of bays) if (r() < 0.55) place(x, z, Math.atan2(dx, dz), r() < 0.12 ? 1 : 0, pickFrom(r, CARS));
  for (const rd of F.roads) {
    const busy = BUSY[rd.c] ?? 0.1, wc = widthOf(rd), lw = wc / rd.l, f = fwdOf(rd);
    const len = walk(rd.p, 1e9, () => {});
    const ok = s => s > 3 && s < len - 3 && !inCut(rd, s, 2.5);
    for (let k = 0; k < rd.l; k++) {
      const off = -wc / 2 + (k + 0.5) * lw, back = !rd.o && k >= f;   // two-way: the lanes right of the way run against it
      const dir = back ? -1 : 1, head = (dx, dy) => Math.atan2(dx * dir, dy * dir);
      const put = (s, kind) => walk(rd.p, 1e9, (x, y, dx, dy) => {
        const wx = x - ox - dy * off, wz = y - oz + dx * off;
        if (!crossingNear(wx, wz, 4.5)) place(wx, wz, head(dx, dy), kind, kind === 2 ? null : pickFrom(r, CARS));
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
  group.add(...vehicleMeshes(cars));
  scene.add(group);
}

// Boxy low-poly vehicles, instanced: four wheels under a body that clears the road, a glasshouse; buses get a
// white body with a dark window band. (Until 14 Dec 2026 one dark block stood in for the wheels, so every car sat
// on a plinth.)
function vehicleMeshes(cars) {
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, ...o });
  const parts = { tyre: [], wheel: [], body: [], cabin: [], busBody: [], busGlass: [] };
  const wheels = (x, z, y, h, r, half, axles) => {          // wheels at ±half across, at each axle offset along
    const cs = Math.cos(h), sn = Math.sin(h);
    for (const a of axles) for (const s of [-half, half]) parts.wheel.push([v(x + s * cs + a * sn, y + r, z - s * sn + a * cs), h, v(0.24, r * 2, r * 2)]);
  };
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  for (const [x, z, h, kind, col] of cars) {
    const y = groundAt(x, z), cs = Math.cos(h), sn = Math.sin(h), at = d => [x + sn * d, z + cs * d];
    if (kind === 2) {
      wheels(x, z, y, h, 0.5, 1.05, [-3.6, 3.9]);
      parts.busBody.push([v(x, y + 0.42, z), h, v(2.5, 2.78, 12)]);
      parts.busGlass.push([v(x, y + 1.55, z), h, v(2.54, 1.05, 11.4)]);
      continue;
    }
    const ute = kind === 1, len = ute ? 5.2 : 4.5, [cx, cz] = at(ute ? 0.7 : -0.15);
    wheels(x, z, y, h, 0.32, 0.76, [-(len / 2 - 0.85), len / 2 - 0.95]);
    parts.tyre.push([v(x, y + 0.2, z), h, v(1.5, 0.2, len - 0.9)]);              // the dark underbody, under the sills
    parts.body.push([v(x, y + 0.36, z), h, v(1.8, 0.62, len), col]);
    parts.cabin.push([v(cx, y + 0.98, cz), h, v(1.58, 0.52, ute ? 2.0 : 2.4)]);
  }
  // A wheel: a 12-sided cylinder lying across the car, unit wide and unit across, its centre at the origin.
  const wheel = new THREE.CylinderGeometry(0.5, 0.5, 1, 12).rotateZ(Math.PI / 2);
  const make = (list, mat, coloured = false, geo = unit) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length)), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    m.count = list.length;
    list.forEach(([p, h, s, c], k) => { m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)); if (coloured) m.setColorAt(k, c); });
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  return [
    make(parts.tyre, std({ color: 0x1d1f21, roughness: 0.9 })),
    make(parts.wheel, std({ color: 0x18191a, roughness: 0.9 }), false, wheel),
    make(parts.body, std({ roughness: 0.35, metalness: 0.5 }), true),
    make(parts.cabin, std({ color: 0x24313b, roughness: 0.12, metalness: 0.5 })),
    make(parts.busBody, std({ color: 0xf1f0ea, roughness: 0.5, metalness: 0.2 })),
    make(parts.busGlass, std({ color: 0x1e2830, roughness: 0.1, metalness: 0.4 })),
  ];
}
