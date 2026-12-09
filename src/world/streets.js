// CBD street furniture from OpenStreetMap (features.json: roads, crossings, built by tools/cbd/build.mjs):
// lane lines and centre lines painted on the carriageways, zebra crossings, and traffic: cars and buses
// standing in the lanes, queued toward the corners as if at the lights. All decorative; the model never sees
// them. Parked traffic stays put in a flood, so the water rising round the cars shows its depth.
import * as THREE from "three/webgpu";
import { S, KIND } from "../sim/solver.js";
import { W, groundAt, cellAt, rng, pickFrom } from "./layout.js";
import { city } from "./city.js";

let group = null, paint = null, paintOn = true;
// Lane lines and crossings show only with the map colours; the aerial photo has the real ones.
export function setStreetPaint(on) { paintOn = on; if (paint) paint.visible = on; }
const LINE = 0.15, DASH = 3, GAP = 6;            // m: Australian urban lane lines, 3 m dashes and 6 m gaps
const END = 9;                                   // m: no markings or traffic this close to a way's ends (junctions)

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
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; paint = null; }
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
  const pos = [];
  const quad = (x, z, dx, dz, len, wid) => {            // centred at (x, z), long axis (dx, dz)
    const nx = -dz * wid / 2, nz = dx * wid / 2, ax = dx * len / 2, az = dz * len / 2;
    const c = [[x - ax - nx, z - az - nz], [x + ax - nx, z + az - nz], [x + ax + nx, z + az + nz], [x - ax + nx, z - az + nz]];
    const y = c.map(([px, pz]) => groundAt(px, pz) + 0.05);
    pos.push(c[0][0], y[0], c[0][1], c[2][0], y[2], c[2][1], c[1][0], y[1], c[1][1], c[0][0], y[0], c[0][1], c[3][0], y[3], c[3][1], c[2][0], y[2], c[2][1]);
  };
  // Lanes sit in the travel width (rd.t), centred between the kerbs (rd.k); see tools/cbd/roads.mjs.
  const widthOf = rd => rd.t ?? rd.w + Math.max(0, rd.l - 2) * 3;
  for (const rd of F.roads) {
    if (rd.c === "service" || rd.l < 2 && !rd.o) continue;
    const wc = widthOf(rd), lw = wc / rd.l;
    for (let k = 1; k < rd.l; k++) {
      const off = -wc / 2 + k * lw, centre = !rd.o && k === rd.l / 2;
      walk(rd.p, centre ? 2 : DASH + GAP, (x, y, dx, dy) => {
        const wx = x - ox - dy * off, wz = y - oz + dx * off;
        if (!onRoad(wx, wz)) return;
        if (centre) for (const d of [-0.18, 0.18]) quad(wx - dy * d, wz + dx * d, dx, dy, 2.05, LINE);   // double centre line
        else quad(wx + dx * DASH / 2, wz + dy * DASH / 2, dx, dy, DASH, LINE);
      }, END, END);
    }
  }
  // Zebra crossings: bars 0.6 m wide every 1.2 m across the road, 3 m long along it.
  for (const p of F.crossings) walk(p, 1.2, (x, y, dx, dy) => {
    const wx = x - ox, wz = y - oz;
    if (onRoad(wx, wz)) quad(wx, wz, -dy, dx, 3, 0.6);
  });
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardNodeMaterial({ color: 0xe9e6dc, roughness: 0.75, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    paint = new THREE.Mesh(g, m);
    paint.receiveShadow = true;
    paint.visible = paintOn;
    group.add(paint);
  }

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
  for (const rd of F.roads) {
    const busy = BUSY[rd.c] ?? 0.1, wc = widthOf(rd), lw = wc / rd.l;
    for (let k = 0; k < rd.l; k++) {
      const off = -wc / 2 + (k + 0.5) * lw, back = !rd.o && k < rd.l / 2;   // two-way: half the lanes run the other way
      const len = walk(rd.p, 1e9, () => {});
      // A queue back from the corner it drives toward, then scattered cars.
      const queue = r() < busy * 1.4 ? Math.floor(r() * 6 * busy + 1) : 0;
      for (let q = 0; q < queue; q++) {
        const s = back ? END + 1 + q * 7 : len - END - 1 - q * 7;
        if (s < END || s > len - END) break;
        walk(rd.p, 1e9, (x, y, dx, dy) => {
          const wx = x - ox - dy * off, wz = y - oz + dx * off;
          place(wx, wz, Math.atan2(back ? -dx : dx, back ? -dy : dy), r() < 0.15 ? 1 : 0, pickFrom(r, CARS));
        }, s, 0);
      }
      walk(rd.p, () => 14 + r() * 50 / busy, (x, y, dx, dy) => {
        if (r() > busy * 1.6) return;
        const wx = x - ox - dy * off, wz = y - oz + dx * off, bus = (rd.c === "busway" || rd.c === "primary") && r() < 0.12;
        place(wx, wz, Math.atan2(back ? -dx : dx, back ? -dy : dy), bus ? 2 : r() < 0.15 ? 1 : 0, bus ? null : pickFrom(r, CARS));
      }, END + r() * 10, END);
    }
  }
  group.add(...vehicleMeshes(cars));
  scene.add(group);
}

// Boxy low-poly vehicles, instanced: tyres, body, glasshouse; buses get a white body with a dark window band.
function vehicleMeshes(cars) {
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, ...o });
  const parts = { tyre: [], body: [], cabin: [], busBody: [], busGlass: [] };
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  for (const [x, z, h, kind, col] of cars) {
    const y = groundAt(x, z), cs = Math.cos(h), sn = Math.sin(h), at = d => [x + sn * d, z + cs * d];
    if (kind === 2) {
      parts.tyre.push([v(x, y, z), h, v(2.3, 0.6, 11.2)]);
      parts.busBody.push([v(x, y + 0.35, z), h, v(2.5, 2.85, 12)]);
      parts.busGlass.push([v(x, y + 1.55, z), h, v(2.54, 1.05, 11.4)]);
      continue;
    }
    const ute = kind === 1, len = ute ? 5.2 : 4.5, [cx, cz] = at(ute ? 0.7 : -0.15);
    parts.tyre.push([v(x, y, z), h, v(1.7, 0.55, len - 0.6)]);
    parts.body.push([v(x, y + 0.38, z), h, v(1.8, 0.62, len), col]);
    parts.cabin.push([v(cx, y + 0.98, cz), h, v(1.58, 0.52, ute ? 2.0 : 2.4)]);
  }
  const make = (list, mat, coloured = false) => {
    const m = new THREE.InstancedMesh(unit, mat, Math.max(1, list.length)), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    m.count = list.length;
    list.forEach(([p, h, s, c], k) => { m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)); if (coloured) m.setColorAt(k, c); });
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  return [
    make(parts.tyre, std({ color: 0x1d1f21, roughness: 0.9 })),
    make(parts.body, std({ roughness: 0.35, metalness: 0.5 }), true),
    make(parts.cabin, std({ color: 0x24313b, roughness: 0.12, metalness: 0.5 })),
    make(parts.busBody, std({ color: 0xf1f0ea, roughness: 0.5, metalness: 0.2 })),
    make(parts.busGlass, std({ color: 0x1e2830, roughness: 0.1, metalness: 0.4 })),
  ];
}
