// Light thrown on the ground after dark, as a map: street lamps' pools, lit shopfronts and lobbies spilling onto
// the footpath in front of them, and the downlights under lit awnings. No real lights (there are thousands of
// sources): a 1 m texture (2 m on phones) over the tile, built once per world from where the sources stand and
// read by the ground (and so the kerb skin) and the lower walls, × uNight. R holds the warm interior and awning
// light, G the street lamps. Drawn for the look: which shops are lit is the facade shader's own choice, repeated
// here (litBay) so the pavement is lit only in front of a lit window.
import * as THREE from "three/webgpu";
import { texture, uniform, vec3 } from "three/tsl";
import { S } from "../sim/solver.js";
import { quality } from "../render/engine.js";

// One texture for every tile, sized for the CBD (2,000 × 2,100 m); smaller tiles use its top-left corner.
const SPAN_X = 2000, SPAN_Z = 2100;
let tex = null, res = 1, NX = 0, NZ = 0, data = null;
const uMap = uniform(new THREE.Vector4(-1000, -1050, 1 / SPAN_X, 1 / SPAN_Z));   // world x0, z0, then 1 / span
const MAX = 2.5;                                       // the brightest a texel stores (bytes are 0 … MAX)

function ensure() {
  if (tex) return;
  res = quality === "low" ? 2 : 1;
  NX = SPAN_X / res; NZ = SPAN_Z / res;
  data = new Uint8Array(NX * NZ * 2);
  tex = new THREE.DataTexture(data, NX, NZ, THREE.RGFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
}
// The light at a world point (xz node): vec3, linear, before uNight. Warm interior white for R, the lamps' warmer
// sodium-ish white for G.
export function nightLightAt(xz) {
  ensure();
  const t = texture(tex, xz.sub(uMap.xy).mul(uMap.zw));
  return { shop: t.r.mul(MAX), lamp: t.g.mul(MAX), col: vec3(1, 0.86, 0.68).mul(t.r.mul(MAX)).add(vec3(1, 0.76, 0.5).mul(t.g.mul(MAX))) };
}

// The facade shader's hash (city.js), in single precision so the same bays come out lit.
const f = Math.fround, fract = x => f(x - Math.floor(x));
export function hash11(x) { const q = fract(f(f(x) * f(0.1031))); const r = f(q * f(q + f(33.33))); return fract(f(r * f(r + r))); }
// Is a ground-storey window lit? id = its column × 11 (row 0); bid from the building's street level and roof.
export function bidOf(base, top) { return f(f(Math.floor(f(f(base) * 10) + 0.5) * 13) + f(Math.floor(f(f(top) * 10) + 0.5) * 7)); }
export const litBay = (col, bid) => hash11(f(f(col * 11) + f(bid * f(2.3)))) >= 0.5;
// Awnings: about three in four have their downlights on (by their index in footpath.json).
export const awningLit = k => hash11(k * 7.31 + 2.9) < 0.75;

// Add light into a channel: a kernel over texels within radius rad of (x, z) world.
function splat(ch, x, z, rad, fn) {
  const i0 = Math.max(0, Math.floor((x - rad - uMap.value.x) / res)), i1 = Math.min(NX - 1, Math.ceil((x + rad - uMap.value.x) / res));
  const j0 = Math.max(0, Math.floor((z - rad - uMap.value.y) / res)), j1 = Math.min(NZ - 1, Math.ceil((z + rad - uMap.value.y) / res));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const px = uMap.value.x + (i + 0.5) * res, pz = uMap.value.y + (j + 0.5) * res, v = fn(px, pz);
    if (v > 0) acc[ch][j * NX + i] += v;
  }
}
let acc = null;
const sat = v => Math.min(1, Math.max(0, v)), sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Rebuild the map from the world just built: lamps [[x, headY, z, groundY]], frontage (city.js: lit-able ground
// storeys' walls) and the CBD's awnings.
export function buildNightLight({ lamps = [], frontage = [], awnings = null, origin = [0, 0] } = {}) {
  ensure();
  const w = S.NX * S.DX, h = S.NY * S.DX;
  uMap.value.set(-w / 2, -h / 2, 1 / SPAN_X, 1 / SPAN_Z);
  acc = [new Float32Array(NX * NZ), new Float32Array(NX * NZ)];
  // Street lamps: illuminance from a point at height H falls as (1 + (r/H)²)^−1.5 for a bare source; a street
  // lantern's optics throw it down and along, so a steeper fall (power 2.5) and a cut-off by about 1.9 H read as
  // the pool under each lamp. 1.1 under the lamp.
  for (const [x, y, z, g] of lamps) {
    const H = Math.max(3, y - g), R = 1.9 * H;
    splat(1, x, z, R, (px, pz) => { const r2 = ((px - x) ** 2 + (pz - z) ** 2) / (H * H); return Math.pow(1 + r2, -2.5) * (1 - sstep(0.6 * R, R, Math.sqrt(r2) * H)) * 1.1; });
  }
  // Lit ground-storey windows: light falling out over the pavement, strongest at the glass and gone by 5.5 m, spreading
  // sideways as it goes. Shops 1, lobbies 0.6.
  for (const { ax, az, bx, bz, nx, nz, cellW, bid, power } of frontage) {
    const uOf = (x, z) => -nz * x + nx * z, ua = uOf(ax, az), ub = uOf(bx, bz), lo = Math.min(ua, ub), hi = Math.max(ua, ub);
    const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L, dir = Math.sign(ub - ua) || 1;
    for (let c = Math.floor(lo / cellW); c * cellW < hi; c++) {
      if (!litBay(c, bid)) continue;
      const u0 = Math.max(lo, c * cellW), u1 = Math.min(hi, (c + 1) * cellW);
      if (u1 - u0 < 0.3) continue;
      // The cell's middle on the wall, and a kernel in wall coordinates (d out, s along).
      const um = (u0 + u1) / 2, sm = (um - ua) * dir, mx = ax + tx * sm, mz = az + tz * sm;
      splat(0, mx + nx * 2.5, mz + nz * 2.5, (u1 - u0) / 2 + 5, (px, pz) => {
        const d = (px - ax) * nx + (pz - az) * nz;
        if (d < -0.3) return 0;
        const s = uOf(px, pz), sw = 0.5 + 0.7 * Math.max(0, d);
        const lat = sat((s - u0 + sw / 2) / sw) * sat((u1 - s + sw / 2) / sw);
        return power * lat / (1 + (Math.max(0, d) / 1.3) ** 2) * (1 - sstep(3, 5.5, d));
      });
    }
  }
  // Awning downlights: every 2.4 m, over the middle of the awning, at its height.
  if (awnings) awnings.forEach(([hh, x0, y0, x1, y1, nx, ny, depth], k) => {
    if (!awningLit(k)) return;
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 2.4)), H = Math.max(2.5, hh);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = x0 + (x1 - x0) * t + nx * depth * 0.5 - origin[0], z = y0 + (y1 - y0) * t + ny * depth * 0.5 - origin[1];
      splat(0, x, z, 2.2 * H, (px, pz) => { const r2 = ((px - x) ** 2 + (pz - z) ** 2) / (H * H); return Math.pow(1 + r2, -1.5) * (1 - sstep(1.6 * H, 2.2 * H, Math.sqrt(r2) * H)) * 0.55; });
    }
  });
  for (let k = 0; k < NX * NZ; k++) {
    data[k * 2] = Math.min(255, Math.round(acc[0][k] / MAX * 255));
    data[k * 2 + 1] = Math.min(255, Math.round(acc[1][k] / MAX * 255));
  }
  acc = null;
  tex.needsUpdate = true;
  stats = { lamps: lamps.length, frontage: frontage.length, awnings: awnings?.length || 0 };
}
let stats = null;
// For console checks: what went in, and the stored light at a world point.
export const nightLightInfo = (x, z) => ({ ...stats, at: x == null ? null : (k => [data[k * 2], data[k * 2 + 1]])(Math.floor((z - uMap.value.y) / res) * NX + Math.floor((x - uMap.value.x) / res)) });
