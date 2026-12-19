// Vehicle bodies, built once in code: each shape is a loft of cross-sections along the car (x across, y up from
// the road, z forward, centred on the car), so a bonnet, a cabin with a sloped windscreen and rear glass, a boot,
// rounded edges and wheel arches cut over the wheels come from one table of stations per shape. Every triangle
// carries a `part` (paint, dark trim, glass, chrome, lenses, number plates, a bus's sign), which the one shared
// material turns into colour, roughness and reflection; the paint colour is per vehicle (an instanced `paint`
// attribute). Plausible shapes by type (hatch, sedan, SUV, wagon, taxi, ute, van, light truck, bus), not any real model.
import * as THREE from "three/webgpu";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

export const PART = { paint: 0, trim: 1, glass: 2, chrome: 3, red: 4, lens: 5, plate: 6, sign: 7, box: 8, taxi: 9 };

// Stations: [z from the rear (m), bottom of the body, belt (top of the doors), top (roof, bonnet or boot), half
// width at the belt, half width at the window base, tag of the stretch to the next station]. Half widths are
// shares of W / 2. Tags: b body, s side windows, p a black pillar, c a painted pillar, W windscreen (top glass
// sloping down to the bonnet, side glass to the pillar), R rear glass, T a tray under a black cover, X a truck's
// box body (white, whatever the cab's paint).
// axles: z of each axle from the rear; r: wheel radius; rail: roof rail over the side windows (m); tumble: how much
// the cabin narrows per metre up; clad: dark cladding along the lower sides; rails: roof rails; taxi: a roof sign.
export const SHAPES = {
  hatch: { kind: 0, L: 4.1, W: 1.76, r: 0.31, axles: [0.74, 3.3], rail: 0.07, tumble: 0.2, st: [
    [0.00, 0.40, 0.80, 0.83, 0.90, 0.85, "b"],
    [0.10, 0.30, 0.93, 0.97, 0.99, 0.93, "b"],
    [0.16, 0.30, 0.95, 1.00, 1.00, 0.93, "R"],
    [0.44, 0.30, 0.96, 1.43, 1.00, 0.93, "c"],
    [0.70, 0.30, 0.96, 1.47, 1.00, 0.93, "s"],
    [1.66, 0.30, 0.95, 1.48, 1.00, 0.93, "p"],
    [1.76, 0.30, 0.95, 1.48, 1.00, 0.93, "s"],
    [2.50, 0.30, 0.93, 1.43, 1.00, 0.93, "W"],
    [3.28, 0.30, 0.90, 0.98, 0.99, 0.93, "b"],
    [3.92, 0.31, 0.86, 0.91, 0.97, 0.91, "b"],
    [4.04, 0.34, 0.80, 0.84, 0.93, 0.88, "b"],
    [4.10, 0.42, 0.72, 0.75, 0.86, 0.82, "b"]] },
  sedan: { kind: 0, L: 4.7, W: 1.82, r: 0.32, axles: [0.98, 3.78], rail: 0.07, tumble: 0.2, st: [
    [0.00, 0.42, 0.82, 0.85, 0.89, 0.85, "b"],
    [0.10, 0.31, 0.94, 0.98, 0.99, 0.93, "b"],
    [0.72, 0.30, 0.96, 1.03, 1.00, 0.93, "R"],
    [1.32, 0.30, 0.96, 1.42, 1.00, 0.93, "c"],
    [1.56, 0.30, 0.96, 1.45, 1.00, 0.93, "s"],
    [2.40, 0.30, 0.95, 1.46, 1.00, 0.93, "p"],
    [2.50, 0.30, 0.95, 1.46, 1.00, 0.93, "s"],
    [3.02, 0.30, 0.93, 1.41, 1.00, 0.93, "W"],
    [3.80, 0.30, 0.90, 0.98, 0.99, 0.93, "b"],
    [4.52, 0.31, 0.86, 0.90, 0.97, 0.91, "b"],
    [4.64, 0.34, 0.80, 0.83, 0.93, 0.88, "b"],
    [4.70, 0.42, 0.72, 0.75, 0.86, 0.82, "b"]] },
  suv: { kind: 0, L: 4.6, W: 1.86, r: 0.36, axles: [0.86, 3.6], rail: 0.09, tumble: 0.16, clad: true, rails: true, st: [
    [0.00, 0.50, 0.92, 0.96, 0.90, 0.86, "b"],
    [0.08, 0.42, 1.06, 1.12, 0.99, 0.94, "b"],
    [0.14, 0.41, 1.08, 1.16, 1.00, 0.94, "R"],
    [0.38, 0.40, 1.09, 1.66, 1.00, 0.94, "c"],
    [0.68, 0.40, 1.09, 1.70, 1.00, 0.94, "s"],
    [1.92, 0.40, 1.08, 1.71, 1.00, 0.94, "p"],
    [2.02, 0.40, 1.08, 1.71, 1.00, 0.94, "s"],
    [2.92, 0.40, 1.06, 1.66, 1.00, 0.94, "W"],
    [3.62, 0.40, 1.02, 1.11, 0.99, 0.94, "b"],
    [4.44, 0.41, 0.98, 1.03, 0.97, 0.92, "b"],
    [4.55, 0.44, 0.92, 0.96, 0.93, 0.89, "b"],
    [4.60, 0.52, 0.84, 0.87, 0.87, 0.83, "b"]] },
  // An estate: the roof runs on to a near-upright tailgate, three side windows.
  wagon: { kind: 0, L: 4.75, W: 1.82, r: 0.32, axles: [0.95, 3.75], rail: 0.07, tumble: 0.2, rails: true, st: [
    [0.00, 0.41, 0.84, 0.87, 0.89, 0.85, "b"],
    [0.10, 0.31, 0.95, 0.99, 0.99, 0.93, "b"],
    [0.16, 0.30, 0.97, 1.03, 1.00, 0.93, "R"],
    [0.40, 0.30, 0.98, 1.44, 1.00, 0.93, "c"],
    [0.60, 0.30, 0.98, 1.47, 1.00, 0.93, "s"],
    [1.38, 0.30, 0.97, 1.48, 1.00, 0.93, "c"],
    [1.50, 0.30, 0.97, 1.48, 1.00, 0.93, "s"],
    [2.38, 0.30, 0.96, 1.48, 1.00, 0.93, "p"],
    [2.48, 0.30, 0.96, 1.48, 1.00, 0.93, "s"],
    [3.02, 0.30, 0.94, 1.43, 1.00, 0.93, "W"],
    [3.80, 0.30, 0.91, 0.99, 0.99, 0.93, "b"],
    [4.56, 0.31, 0.87, 0.91, 0.97, 0.91, "b"],
    [4.68, 0.34, 0.81, 0.84, 0.93, 0.88, "b"],
    [4.75, 0.42, 0.73, 0.76, 0.86, 0.82, "b"]] },
  ute: { kind: 1, L: 5.3, W: 1.86, r: 0.38, axles: [1.02, 4.12], rail: 0.09, tumble: 0.14, clad: true, st: [
    [0.00, 0.55, 1.00, 1.02, 0.95, 0.93, "T"],
    [0.06, 0.48, 1.07, 1.09, 1.00, 0.98, "T"],
    [1.56, 0.48, 1.07, 1.09, 1.00, 0.98, "b"],
    [1.62, 0.48, 1.08, 1.16, 1.00, 0.93, "R"],
    [1.72, 0.48, 1.09, 1.77, 1.00, 0.93, "c"],
    [1.86, 0.48, 1.09, 1.79, 1.00, 0.93, "s"],
    [2.78, 0.48, 1.08, 1.79, 1.00, 0.93, "p"],
    [2.88, 0.48, 1.08, 1.79, 1.00, 0.93, "s"],
    [3.36, 0.48, 1.07, 1.76, 1.00, 0.93, "W"],
    [4.16, 0.48, 1.04, 1.13, 0.99, 0.94, "b"],
    [5.14, 0.49, 1.00, 1.06, 0.97, 0.92, "b"],
    [5.25, 0.52, 0.94, 0.98, 0.93, 0.89, "b"],
    [5.30, 0.58, 0.86, 0.89, 0.87, 0.83, "b"]] },
  // A light truck: a cab-over cab in the vehicle's paint before a white box body, dual rear wheels.
  truck: { kind: 1, L: 5.7, W: 2.0, r: 0.37, axles: [1.15, 4.45], rail: 0.12, tumble: 0.03, clad: true, truck: true, st: [
    [0.00, 0.78, 2.92, 2.98, 0.98, 0.97, "X"],
    [0.05, 0.72, 2.96, 3.04, 1.00, 0.99, "X"],
    [3.60, 0.72, 2.96, 3.04, 1.00, 0.99, "b"],
    [3.68, 0.58, 1.28, 2.32, 0.97, 0.92, "c"],
    [3.78, 0.56, 1.30, 2.38, 0.98, 0.93, "s"],
    [5.32, 0.56, 1.28, 2.36, 0.98, 0.93, "W"],
    [5.52, 0.56, 1.22, 1.30, 0.98, 0.93, "b"],
    [5.62, 0.58, 1.10, 1.16, 0.96, 0.91, "b"],
    [5.70, 0.64, 0.98, 1.02, 0.92, 0.88, "b"]] },
  van: { kind: 1, L: 5.0, W: 1.9, r: 0.33, axles: [0.95, 3.95], rail: 0.2, tumble: 0.03, st: [
    [0.00, 0.40, 1.08, 1.92, 0.95, 0.92, "b"],
    [0.06, 0.36, 1.10, 1.98, 1.00, 0.97, "b"],
    [3.50, 0.36, 1.10, 1.98, 1.00, 0.97, "s"],
    [4.12, 0.36, 1.10, 1.96, 1.00, 0.97, "W"],
    [4.64, 0.36, 1.03, 1.12, 0.99, 0.95, "b"],
    [4.92, 0.38, 0.98, 1.02, 0.96, 0.92, "b"],
    [5.00, 0.44, 0.88, 0.91, 0.90, 0.86, "b"]] },
  // A low-floor city bus: flat sides with a band of windows, a white band over them, a near-flat front (its
  // windscreen and sign are drawn on the front face, details()).
  bus: { kind: 2, L: 12, W: 2.5, r: 0.5, axles: [2.45, 9.85], rail: 0.5, tumble: 0.02, clad: true, st: [
    [0.00, 0.42, 1.12, 3.04, 0.97, 0.95, "b"],
    [0.10, 0.36, 1.16, 3.14, 1.00, 0.98, "b"],
    [0.45, 0.36, 1.16, 3.15, 1.00, 0.98, "s"],
    [11.55, 0.36, 1.16, 3.14, 1.00, 0.98, "b"],
    [11.90, 0.37, 1.14, 3.10, 0.99, 0.97, "b"],
    [12.00, 0.42, 1.08, 3.00, 0.96, 0.94, "b"]] },
};
SHAPES.taxi = { ...SHAPES.sedan, taxi: true };
// From afar (and for the cheap build): one coarse shape per group, scaled per vehicle to its own size.
export const FAR = {
  car: { L: 4.5, W: 1.8, H: 1.45, rail: 0.07, tumble: 0.2, st: [
    [0.00, 0.32, 0.86, 0.90, 0.92, 0.88, "b"],
    [0.60, 0.30, 0.95, 1.00, 1.00, 0.93, "R"],
    [1.30, 0.30, 0.95, 1.43, 1.00, 0.93, "s"],
    [2.90, 0.30, 0.93, 1.43, 1.00, 0.93, "W"],
    [3.65, 0.30, 0.90, 0.97, 1.00, 0.93, "b"],
    [4.50, 0.33, 0.80, 0.83, 0.92, 0.88, "b"]] },
  tall: { L: 5.0, W: 1.88, H: 1.8, rail: 0.09, tumble: 0.14, st: [
    [0.00, 0.44, 1.02, 1.70, 0.94, 0.90, "R"],
    [0.20, 0.42, 1.08, 1.80, 1.00, 0.93, "s"],
    [3.20, 0.42, 1.07, 1.78, 1.00, 0.93, "W"],
    [4.00, 0.42, 1.03, 1.12, 1.00, 0.93, "b"],
    [5.00, 0.46, 0.92, 0.96, 0.92, 0.88, "b"]] },
  truck: { L: 5.7, W: 2.0, H: 3.04, rail: 0.12, tumble: 0.03, st: [
    [0.00, 0.76, 2.94, 3.0, 0.98, 0.97, "X"],
    [3.60, 0.72, 2.96, 3.04, 1.00, 0.99, "b"],
    [3.68, 0.56, 1.28, 2.34, 0.97, 0.92, "s"],
    [5.38, 0.56, 1.26, 2.34, 0.98, 0.93, "W"],
    [5.70, 0.62, 1.0, 1.04, 0.92, 0.88, "b"]] },
  bus: { L: 12, W: 2.5, H: 3.15, rail: 0.5, tumble: 0.02, st: [
    [0.00, 0.40, 1.14, 3.10, 0.98, 0.96, "b"],
    [0.40, 0.36, 1.16, 3.15, 1.00, 0.98, "s"],
    [11.80, 0.36, 1.16, 3.14, 1.00, 0.98, "b"],
    [12.00, 0.40, 1.10, 3.02, 0.97, 0.95, "b"]] },
};
export const FAR_OF = { hatch: "car", sedan: "car", taxi: "car", wagon: "car", suv: "tall", ute: "tall", van: "tall", truck: "truck", bus: "bus" };
export const heightOf = s => Math.max(...s.st.map(r => r[3]));

// Where the glowing lamps of a moving vehicle go (vehicles.js), over the lenses drawn on the body: [x, y, z,
// width, height] of the right-hand lamp in the car's frame (mirrored for the left), front and rear.
export function lampsOf(s) {
  const f = s.st[s.st.length - 1], b = s.st[0], hw = s.W / 2, L = s.L;
  const bus = s.kind === 2;
  const head = bus ? [hw * 0.72, 0.62, L / 2, 0.34, 0.2] : [hw * f[4] * 0.66, f[2] - 0.1, L / 2, hw * f[4] * 0.34, 0.11];
  const tail = bus ? [hw * 0.84, 1.0, -L / 2, 0.24, 0.5] : s.truck ? [hw * 0.8, b[1] + 0.22, -L / 2, 0.26, 0.14]
    : [hw * b[4] * 0.74, b[2] - 0.1, -L / 2, hw * b[4] * 0.3, s.kind === 1 ? 0.24 : 0.13];
  return { head, tail };
}

// The cross-section at one station, half of it (x ≥ 0), bottom centre round to roof centre, with the class of each
// segment between consecutive points.
const SEG = ["under", "sill", "low", "side", "shoulder", "ledge", "window", "rail", "roof"];
const COARSE_SEG = ["side", "window", "rail", "roof"];
function section(s, v, coarse) {
  const [, bot, belt, top0, hwF, twF] = v, top = Math.max(top0, belt + 0.02);
  const hw = (s.W / 2) * hwF, twb = (s.W / 2) * twF;
  const wt = Math.max(belt + 0.012, top - s.rail), twt = twb - s.tumble * (wt - belt), rr = Math.min(0.07, (top - wt) * 0.6 + 0.01);
  const D = belt - 0.08;
  const lo = y => Math.min(y, D);
  if (coarse) return [[hw, bot], [hw, belt], [twt, wt], [twt - 0.06, top - 0.01], [0, top]];
  return [[0, bot], [hw - 0.08, bot], [hw - 0.01, lo(bot + 0.08)], [hw, lo(bot + 0.3)], [hw, D], [hw - 0.025, belt], [twb, belt + 0.012],
    [twt, wt], [Math.max(0.05, twt - rr), top - 0.012], [0, top]];
}

// Which part each segment of a stretch is, by the stretch's tag (see SHAPES) and whether it is at an end (bumpers).
function partOf(seg, tag, end, clad) {
  if (tag === "X" && seg !== "under" && seg !== "sill") return PART.box;
  switch (seg) {
    case "under": case "sill": return PART.trim;
    case "low": return clad ? PART.trim : PART.paint;
    case "window": return tag === "s" || tag === "W" || tag === "R" ? PART.glass : tag === "p" ? PART.trim : PART.paint;
    case "roof": return tag === "W" || tag === "R" ? PART.glass : tag === "T" ? PART.trim : PART.paint;
    default: return PART.paint;
  }
}

// Linear between the stations either side of z.
function stationAt(st, z) {
  let i = 0; while (i < st.length - 2 && st[i + 1][0] <= z) i++;
  const a = st[i], b = st[i + 1], t = Math.max(0, Math.min(1, (z - a[0]) / (b[0] - a[0] || 1)));
  return [z, ...a.slice(1, 6).map((x, k) => x + (b[k + 1] - x) * t), a[6]];
}

// Build a shape: → BufferGeometry (non-indexed, creased normals) with `part`.
export function buildShape(s, coarse = false) {
  const st = s.st, L = s.L;
  let zs = st.map(r => r[0]);
  if (!coarse) for (const a of s.axles) { const R = s.r + 0.08; for (const f of [-1, -0.8, -0.5, -0.17, 0.17, 0.5, 0.8, 1]) zs.push(a + f * R); }
  zs = [...new Set(zs.map(z => Math.round(Math.max(0, Math.min(L, z)) * 1000) / 1000))].sort((a, b) => a - b);
  // Each station: its values, the bottom raised over the wheels into an arch.
  const rows = zs.map(z => {
    const v = stationAt(st, z);
    if (!coarse) for (const a of s.axles) {
      const R = s.r + 0.08, d = z - a;
      if (Math.abs(d) < R - 1e-6) v[1] = Math.max(v[1], s.r + Math.sqrt(R * R - d * d));
    }
    return { z: z - L / 2, pts: section(s, v, coarse) };
  });
  const segs = coarse ? COARSE_SEG : SEG;
  const pos = [], part = [];
  const tri = (a, b, c, p) => { pos.push(...a, ...b, ...c); part.push(p, p, p); };
  const quad = (a, b, c, d, p) => { tri(a, b, c, p); tri(a, c, d, p); };
  for (let k = 0; k + 1 < rows.length; k++) {
    const A = rows[k], B = rows[k + 1], zm = (zs[k] + zs[k + 1]) / 2, tag = stationAt(st, zm)[6];
    const end = zm < 0.2 || zm > L - 0.2;
    for (let i = 0; i + 1 < A.pts.length; i++) {
      const p = partOf(segs[i], tag, end, s.clad);
      for (const side of [1, -1]) {
        const a = [side * A.pts[i][0], A.pts[i][1], A.z], b = [side * A.pts[i + 1][0], A.pts[i + 1][1], A.z];
        const c = [side * B.pts[i + 1][0], B.pts[i + 1][1], B.z], d = [side * B.pts[i][0], B.pts[i][1], B.z];
        // Outward winding on the right (x > 0) side; mirrored on the left.
        if (side > 0) quad(a, b, c, d, p); else quad(a, d, c, b, p);
      }
    }
  }
  // End caps: horizontal bands across the end section, each its segment's part (the lowest dark: bumpers).
  for (const [R, dir, tag] of [[rows[0], -1, st[0][6]], [rows[rows.length - 1], 1, st[st.length - 2][6]]]) {
    const pts = R.pts;
    for (let i = 0; i + 1 < pts.length; i++) {
      let p = coarse ? (i === 0 && s.clad ? PART.trim : PART.paint) : i < 2 || (i === 2 && s.clad) ? PART.trim : PART.paint;
      if (tag === "X" && (coarse || i >= 2)) p = PART.box;
      const a = [-pts[i][0], pts[i][1], R.z], b = [pts[i][0], pts[i][1], R.z], c = [pts[i + 1][0], pts[i + 1][1], R.z], d = [-pts[i + 1][0], pts[i + 1][1], R.z];
      if (dir > 0) quad(a, b, c, d, p); else quad(b, a, d, c, p);
    }
  }
  if (!coarse) details(s, tri, quad);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("part", new THREE.Float32BufferAttribute(part, 1));
  return toCreasedNormals(g, 0.6);   // (non-indexed already: the same geometry, normals added)
}

// Small things on the body: lamp lenses, number plates, a grille, mirrors, a bus's door, sign and roof pod.
function details(s, tri, quad) {
  const L = s.L, hw = s.W / 2;
  const face = (x0, x1, y0, y1, z, dir, p) => {      // a flat rectangle across the car facing dir (±1 along z)
    const a = [x0, y0, z], bb = [x1, y0, z], c = [x1, y1, z], d = [x0, y1, z];
    if (dir > 0) quad(a, bb, c, d, p); else quad(bb, a, d, c, p);
  };
  const box = (cx, cy, cz, sx, sy, sz, p) => {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    face(x0, x1, y0, y1, z1, 1, p); face(x0, x1, y0, y1, z0, -1, p);
    quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], p); quad([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], p);
    quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], p); quad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], p);
  };
  const { head, tail } = lampsOf(s), e = 0.006;
  const zf = L / 2 + e, zr = -L / 2 - e;
  for (const sx of [1, -1]) {
    const [hx, hy, , hwid, hh] = head, [tx, ty, , twid, th] = tail;
    face(Math.min(sx * (hx - hwid / 2), sx * (hx + hwid / 2)), Math.max(sx * (hx - hwid / 2), sx * (hx + hwid / 2)), hy - hh / 2, hy + hh / 2, zf, 1, PART.lens);
    face(Math.min(sx * (tx - twid / 2), sx * (tx + twid / 2)), Math.max(sx * (tx - twid / 2), sx * (tx + twid / 2)), ty - th / 2, ty + th / 2, zr, -1, PART.red);
  }
  if (s.kind === 2) {
    // Bus: the sign over the windscreen, a door on the kerb side (left, +x), an air-conditioning pod on the roof.
    face(-hw * 0.84, hw * 0.84, 1.0, 2.6, zf, 1, PART.glass);
    face(-hw * 0.7, hw * 0.7, 2.66, 2.9, zf + 0.002, 1, PART.sign);
    face(-0.26, 0.26, 0.42, 0.62, zr, -1, PART.plate);
    const xd = hw + 0.006;
    for (const [z0, z1] of [[L / 2 - 1.55, L / 2 - 0.35], [L / 2 - 6.6, L / 2 - 5.4]])
      quad([xd, 0.4, z0], [xd, 2.62, z0], [xd, 2.62, z1], [xd, 0.4, z1], PART.glass);
    box(0, 3.3, -0.4, 1.7, 0.3, 3.2, PART.chrome);
    return;
  }
  const fb = s.st[s.st.length - 1][1], bb = s.st[0][1];
  face(-0.26, 0.26, fb + 0.05, fb + 0.16, zf + 0.002, 1, PART.plate);               // plates, on the bumpers
  face(-0.26, 0.26, bb + 0.1, bb + 0.21, zr - 0.002, -1, PART.plate);
  face(-head[0] + head[3] / 2 + 0.04, head[0] - head[3] / 2 - 0.04, head[1] - 0.06, head[1] + 0.04, zf, 1, PART.trim);   // grille
  // Mirrors at the foot of the windscreen.
  const iw = s.st.findIndex(r => r[6] === "W"), w = s.st[iw + 1], zm = w[0] - L / 2 - 0.25, ym = w[2] + 0.08;
  for (const sx of [1, -1]) box(sx * (hw + 0.06), ym - 0.02, zm, 0.13, 0.1, 0.08, PART.trim);
  // Roof rails (SUVs, wagons), along the roof's edges from the rear pillar to the windscreen.
  if (s.rails) {
    const i0 = s.st.findIndex(r => r[6] === "R") + 1, iw = s.st.findIndex(r => r[6] === "W");
    const z0 = s.st[i0][0] + 0.1, z1 = s.st[iw][0] - 0.05, v = stationAt(s.st, (z0 + z1) / 2), rx = section(s, v, false)[8][0] - 0.03;
    for (const sx of [1, -1]) box(sx * rx, v[3] + 0.03, (z0 + z1) / 2 - L / 2, 0.05, 0.05, z1 - z0, PART.trim);
  }
  // A taxi's roof sign, over the middle of the roof.
  if (s.taxi) {
    const i0 = s.st.findIndex(r => r[6] === "c"), iw = s.st.findIndex(r => r[6] === "W"), zm = (s.st[i0][0] + s.st[iw][0]) / 2;
    const y = stationAt(s.st, zm)[3];
    box(0, y + 0.025, zm - L / 2, 0.84, 0.05, 0.34, PART.trim);
    box(0, y + 0.13, zm - L / 2, 0.76, 0.16, 0.28, PART.taxi);
  }
  if (s.truck) return;
  // Door seams: thin dark lines down the sides at the front and back of each door, from the window to the sill.
  const seams = [];
  for (let i = 0; i < s.st.length; i++) {
    const [z, , , , , , tag] = s.st[i], prev = s.st[i - 1]?.[6];
    if (tag === "p") seams.push(z + 0.05);                                   // between the doors, under the pillar
    if (tag === "W") seams.push(Math.min(s.st[i + 1][0] - 0.05, s.axles[1] - s.r - 0.14));   // the front of the front door, behind the arch
    if (tag === "s" && prev === "c") seams.push(z + 0.02);                   // the back of the rear door
  }
  for (const z0 of seams) {
    const v = stationAt(s.st, z0), z = z0 - L / 2, x = (s.W / 2) * v[4] + 0.004, y1 = v[2] - 0.04;
    let y0 = v[1] + 0.12;
    for (const a of s.axles) { const R = s.r + 0.08, d = z0 - a; if (Math.abs(d) < R) y0 = Math.max(y0, s.r + Math.sqrt(R * R - d * d) + 0.04); }
    for (const sx of [1, -1]) {
      const a = [sx * x, y0, z - 0.008], b = [sx * x, y1, z - 0.008], c = [sx * x, y1, z + 0.008], d = [sx * x, y0, z + 0.008];
      if (sx > 0) quad(a, b, c, d, PART.trim); else quad(a, d, c, b, PART.trim);
    }
  }
}

// A wheel: a 14-sided tyre lying across the car (unit size: 1 wide, 1 across) with a hub on each face (`part` 3).
export function wheelGeometry() {
  const tyre = new THREE.CylinderGeometry(0.5, 0.5, 1, 14, 1, false).rotateZ(Math.PI / 2).toNonIndexed();
  const hubs = [1, -1].map(s => new THREE.CircleGeometry(0.31, 10).rotateY(s * Math.PI / 2).translate(s * 0.505, 0, 0).toNonIndexed());
  const pos = [], part = [], nor = [];
  for (const [g, p] of [[tyre, PART.trim], ...hubs.map(h => [h, PART.chrome])]) {
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) part.push(p);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("part", new THREE.Float32BufferAttribute(part, 1));
  return g;
}
