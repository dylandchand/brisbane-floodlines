// Railway tracks on the ground (rails.json, tools/cbd/rails.mjs): Roma Street's yard and platforms, the cutting by Creek Street, South
// Brisbane's line. A bed of ballast, sleepers and two rails (three where both gauges share a track) along each mapped line, put
// into the bridges' own mesh (bridges.js), whose material they share, so they cost no shader and no draw of their own.
// Where a track runs is OpenStreetMap's; the bed, the sleepers' spacing and the rails are ours. The bed follows the drawn ground,
// evened over 15 m along the track as a train needs it, never under the ground.
import * as THREE from "three/webgpu";
import { quality } from "../render/engine.js";
import { groundAt } from "./layout.js";

const STEP = 5, SPACING = 0.72, UP = 0.16;                         // m: along the bed, between sleepers, the bed over the ground
const BALLAST = new THREE.Color("#756c61"), SHOULDER = new THREE.Color("#686056"), SLEEPER = new THREE.Color("#9b9488"), STEEL = new THREE.Color("#5b524b");
const HALF = [[0.5335], [0.7175], [0.5335, 0.7175]];               // half a gauge; both on one track share the left rail

// → a geometry (position, colour, normal, no index), or null. ox, oz: from the tile's corner to its middle.
export function trackGeometry(lines, ox, oz) {
  if (!lines?.length) return null;
  const pos = [], col = [], fine = quality !== "low";
  // Wound as ribbon() in bridges.js winds its tops: facing up.
  const quad = (a, b, c, d, k) => { pos.push(...a, ...c, ...b, ...a, ...d, ...c); for (let i = 0; i < 6; i++) col.push(k.r, k.g, k.b); };
  for (const [g, ...p] of lines) {
    const xs = [], zs = []; let left = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i] / 10 - ox, az = p[i + 1] / 10 - oz, bx = p[i + 2] / 10 - ox, bz = p[i + 3] / 10 - oz, L = Math.hypot(bx - ax, bz - az);
      let d = left; for (; d < L; d += STEP) { xs.push(ax + (bx - ax) * d / L); zs.push(az + (bz - az) * d / L); }
      left = d - L;
    }
    const ex = p[p.length - 2] / 10 - ox, ez = p[p.length - 1] / 10 - oz;
    if (!xs.length || Math.hypot(ex - xs[xs.length - 1], ez - zs[zs.length - 1]) > 1) { xs.push(ex); zs.push(ez); }
    const N = xs.length; if (N < 2) continue;
    const dir = k => { const a = Math.max(0, k - 1), b = Math.min(N - 1, k + 1), dx = xs[b] - xs[a], dz = zs[b] - zs[a], m = Math.hypot(dx, dz) || 1; return [dx / m, dz / m]; };
    const D = xs.map((_, k) => dir(k)), raw = xs.map((x, k) => Math.max(...[-1.5, 0, 1.5].map(o => groundAt(x - D[k][1] * o, zs[k] + D[k][0] * o))));
    const Y = raw.map((y, k) => Math.max(y, (raw[Math.max(0, k - 1)] + y + raw[Math.min(N - 1, k + 1)]) / 3) + UP);
    const at = (k, o, h = 0) => [xs[k] - D[k][1] * o, Y[k] + h, zs[k] + D[k][0] * o];
    for (let k = 0; k < N - 1; k++) {
      const strip = (l, r, hl, hr, c) => quad(at(k, l, hl), at(k, r, hr), at(k + 1, r, hr), at(k + 1, l, hl), c);
      strip(1.55, -1.55, 0, 0, BALLAST);
      strip(2.15, 1.55, -UP - 0.25, 0, SHOULDER); strip(-1.55, -2.15, 0, -UP - 0.25, SHOULDER);
      const sets = HALF[g], rails = [HALF[g][0], ...sets.map((h, i) => i ? HALF[g][0] - 2 * h : -h)];
      for (const r of rails) {
        strip(r + 0.035, r - 0.035, 0.15, 0.15, STEEL);
        if (fine) { strip(r + 0.075, r + 0.035, 0, 0.15, STEEL); strip(r - 0.035, r - 0.075, 0.15, 0, STEEL); }
      }
      if (!fine) continue;
      const L = Math.hypot(xs[k + 1] - xs[k], zs[k + 1] - zs[k]), n = Math.max(1, Math.round(L / SPACING)), w = g ? 1.25 : 1.05;
      for (let i = 0; i < n; i++) {
        const t0 = (i + 0.5) / n - 0.11 / L, t1 = t0 + 0.22 / L, a = at(k, w, 0.03), b = at(k, -w, 0.03), c = at(k + 1, -w, 0.03), d = at(k + 1, w, 0.03), mix = (u, v, t) => u.map((q, j) => q + (v[j] - q) * t);
        quad(mix(a, d, t0), mix(b, c, t0), mix(b, c, t1), mix(a, d, t1), SLEEPER);
      }
    }
  }
  const G = new THREE.BufferGeometry();
  G.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); G.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); G.computeVertexNormals();
  return G;
}
