// Bounced light on the block of the street look. The city's fill light is one hemisphere the same everywhere: a street between
// towers gets as much sky as a park, and a sunlit wall lights nothing across from it, so shade is flat and blue. Here
// the fill is worked out per place (bounce-worker.js): how much sky a point can see and from which side, and the
// sunlight that comes back off walls, paving and leaves, in their colours. It replaces the hemisphere light inside the
// block for every lit material at once, through the hemisphere light's own node, so nothing opts in one by one.
import * as THREE from "three/webgpu";
import { vec3, float, uniform, If, texture3D, positionWorld, normalWorld, normalWorldGeometry, max, mix, clamp } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { W, cellAt, groundAt } from "../world/layout.js";
import { city, topAt, wallColour } from "../world/city.js";
import { treesNear } from "../world/props.js";
import { deckOver } from "../world/bridges.js";
import { sunNow } from "../render/sky.js";
import { LOOK, BOX, inBlock, blockView } from "./block.js";
import { loadMaterials } from "./materials.js";

const DX = 2.5, Y0 = 0;                     // m between probes; the lowest probes' height is set from the ground
const P = { nx: Math.round((BOX.x1 - BOX.x0) / DX) + 1, ny: 17, nz: Math.round((BOX.z1 - BOX.z0) / DX) + 1, x0: BOX.x0, y0: Y0, z0: BOX.z0, dx: DX, dy: DX };
const dz = P.nz + 2;
let tex = null, worker = null, traced = false, busy = false, last = null, stats = {};
export const uBounce = uniform(0), uGain = uniform(1.9), uFill = uniform(1.8), uY0 = uniform(0);
export const bounceStats = () => ({ ...stats, on: uBounce.value, traced });

function volume() {
  if (tex) return tex;
  tex = new THREE.Data3DTexture(new Uint16Array(P.nx * P.ny * dz * 3 * 4), P.nx, P.ny, dz * 3);
  Object.assign(tex, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, unpackAlignment: 1, generateMipmaps: false, needsUpdate: true });
  return tex;
}

// The hemisphere light inside the block: sky by how much of it is seen, plus the bounce; blends to the plain light at
// its edges. Also leaves `blockSky` on the build context (the share of the open sky's light), for the sky
// environment's diffuse light (below).
class BlockHemisphereNode extends THREE.HemisphereLightNode {
  static get type() { return "BlockHemisphereNode"; }
  setup(builder) {
    if (!LOOK) return super.setup(builder);
    const w = normalWorld.dot(this.lightDirectionNode).mul(0.5).add(0.5);
    const open = mix(this.groundColorNode, this.colorNode, w);
    const E = vec3(open).toVar(), seen = float(1).toVar();
    // Leaves and bark keep half the plain light: light passes through leaves, and a crown already shades its own inside.
    const k = inBlock().mul(uBounce).mul(builder.material?.userData.blockSoft ? 0.45 : 1).toVar();
    If(k.greaterThan(0.001), () => {
      // Read a metre and a bit out from the surface, off the wall it lies on.
      const q = positionWorld.add(normalWorldGeometry.mul(1.4)), n = normalWorld;
      const g = clamp(q.sub(vec3(P.x0, uY0, P.z0)).div(DX), vec3(0), vec3(P.nx - 1, P.ny - 1, P.nz - 1)).add(0.5);
      const at = s => texture3D(volume(), vec3(g.x.div(P.nx), g.y.div(P.ny), g.z.add(1 + s * dz).div(dz * 3))).level(0);
      const a = at(0), b = at(1), d = at(2);
      const v = clamp(a.x.add(a.yzw.dot(n).mul(2 / 3)), 0, 1);
      const lit = b.rgb.mul(Math.PI).mul(max(d.xyz.dot(n).mul(2 / 3).add(1), 0.12)).mul(uGain);
      E.assign(mix(open, this.colorNode.mul(vec3(1, 0.985, 0.95)).mul(v).mul(uFill).add(lit), k));
      // Against what an open field would see facing the same way.
      seen.assign(mix(float(1), clamp(v.div(max(n.y.mul(0.5).add(0.5), 0.15)), 0, 1), k));
    });
    builder.context.irradiance.addAssign(E);
    builder.context.blockSky = seen;
  }
}

THREE.HemisphereLight.registerNode(BlockHemisphereNode);
// The sky environment's diffuse light goes through the same share of sky (its reflections are left alone), and water,
// which mirrors the street by its own pass, reflects the plain sky only where sky is seen.
const indirect = THREE.PhysicalLightingModel.prototype.indirect;
THREE.PhysicalLightingModel.prototype.indirect = function (builder) {
  const c = builder.context;
  if (c.blockSky) {
    if (c.iblIrradiance) c.iblIrradiance.mulAssign(c.blockSky);
    if (builder.material?.userData.blockMirror) c.radiance.mulAssign(c.blockSky);
  }
  return indirect.call(this, builder);
};

// The block's solids on a 2.5 m grid out to 110 m round it, for the worker.
function solids() {
  const M = 110, c = DX, x0 = BOX.x0 - M, z0 = BOX.z0 - M, n = Math.ceil((Math.max(BOX.x1 - BOX.x0, BOX.z1 - BOX.z0) + 2 * M) / c), n2 = n * n;
  const top = new Float32Array(n2).fill(-1e6), gnd = new Float32Array(n2), slab = new Float32Array(n2).fill(1e6), wall = new Float32Array(n2 * 3).fill(0.35), floor = new Float32Array(n2 * 3), roof = new Float32Array(n2 * 3).fill(0.3);
  const D = city.data, ox = D.meta.width / 2, oz = D.meta.height / 2;
  let lo = Infinity;
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const x = x0 + (i + 0.5) * c, z = z0 + (j + 0.5) * c;
    const inside = Math.abs(x) < ox - 3 && Math.abs(z) < oz - 3;
    gnd[k] = inside ? groundAt(x, z) : -1e3;
    if (!inside) { gnd[k] = groundAt(Math.max(-ox + 3, Math.min(ox - 3, x)), Math.max(-oz + 3, Math.min(oz - 3, z))); }
    if (x > BOX.x0 && x < BOX.x1 && z > BOX.z0 && z < BOX.z1) lo = Math.min(lo, gnd[k]);
    const cell = cellAt(x, z), kind = cell >= 0 ? S.kind[cell] : -1;
    floor.set(kind === KIND.ROAD ? [0.075, 0.075, 0.078] : kind === KIND.PARK ? [0.09, 0.13, 0.05] : kind === KIND.CHANNEL ? [0.05, 0.055, 0.05] : [0.33, 0.31, 0.27], k * 3);
    const d = deckOver(x, z); if (d < 1e5 && d > gnd[k] + 2) slab[k] = d;
  }
  D.buildings.forEach((b, bi) => {
    if (b.hidden || b.open) return;
    const r = b.rings[0]; let X0 = Infinity, X1 = -Infinity, Z0 = Infinity, Z1 = -Infinity;
    for (let i = 0; i < r.length; i += 2) { X0 = Math.min(X0, r[i]); X1 = Math.max(X1, r[i]); Z0 = Math.min(Z0, r[i + 1]); Z1 = Math.max(Z1, r[i + 1]); }
    const i0 = Math.max(0, Math.floor((X0 - ox - x0) / c)), i1 = Math.min(n - 1, Math.ceil((X1 - ox - x0) / c)), j0 = Math.max(0, Math.floor((Z0 - oz - z0) / c)), j1 = Math.min(n - 1, Math.ceil((Z1 - oz - z0) / c));
    if (i0 > i1 || j0 > j1) return;
    const { wall: w, glass } = wallColour(bi), col = [w.r, w.g, w.b].map(v => v * (1 - glass * 0.85) + 0.03 * glass);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const lx = x0 + (i + 0.5) * c + ox, lz = z0 + (j + 0.5) * c + oz;
      let inn = false;
      for (const q of b.rings) for (let a = 0, e = q.length - 2; a < q.length; e = a, a += 2)
        if ((q[a + 1] > lz) !== (q[e + 1] > lz) && lx < q[a] + (q[e] - q[a]) * (lz - q[a + 1]) / (q[e + 1] - q[a + 1])) inn = !inn;
      if (!inn) continue;
      const k = j * n + i, t = b.base * W.vex + topAt(bi, lx, lz);
      if (t > top[k]) { top[k] = t; wall.set(col, k * 3); }
    }
  });
  // Leaves: each crown's blobs, a cell of crown stopping up to a quarter of the light through it (more in its middle).
  const y0 = Math.floor(lo) - 1, nl = 26, leaf = new Uint8Array(n2 * nl);
  const cx = (BOX.x0 + BOX.x1) / 2, cz = (BOX.z0 + BOX.z1) / 2; let crowns = 0;
  for (const t of treesNear(cx, cz, 260)) for (const [bx, by, bz, rx, ry] of t.crown || []) {
    crowns++;
    for (let l = Math.max(0, Math.floor((by - ry - y0) / c)); l <= Math.min(nl - 1, Math.floor((by + ry - y0) / c)); l++)
      for (let j = Math.max(0, Math.floor((bz - rx - z0) / c)); j <= Math.min(n - 1, Math.floor((bz + rx - z0) / c)); j++)
        for (let i = Math.max(0, Math.floor((bx - rx - x0) / c)); i <= Math.min(n - 1, Math.floor((bx + rx - x0) / c)); i++) {
          const d = Math.hypot((x0 + (i + 0.5) * c - bx) / rx, (y0 + (l + 0.5) * c - by) / ry, (z0 + (j + 0.5) * c - bz) / rx);
          if (d < 1.05) { const v = l * n2 + j * n + i; leaf[v] = Math.max(leaf[v], Math.round(255 * Math.min(0.24, 0.36 * (1.2 - d)))); }
        }
  }
  P.y0 = y0 + 1.6 + 0.6; uY0.value = P.y0;
  stats.crowns = crowns; stats.cells = n;
  return { n, nl, c, x0, z0, y0, top, gnd, slab, leaf, wall, floor, roof, p: { ...P } };
}

let grid = null, wanted = false, fresh = false, clock = 0;
// The world was built (again): forget the old light. The new is worked out once the first view is ready (startLook).
export function buildBounce() {
  worker?.terminate(); worker = null; traced = busy = fresh = false; last = null; uBounce.value = 0;
  if (wanted) startLook();
}
export function startLook() {
  wanted = true;
  if (!LOOK || worker || S.scene !== "cbd" || !city.data) return;
  loadMaterials();
  const t0 = performance.now(), w = worker = new Worker(new URL("./bounce-worker.js", import.meta.url), { type: "module" });
  w.onerror = e => { console.warn("bounced light:", e.message); w.terminate(); };
  w.onmessage = ({ data }) => {
    if (w !== worker) return;
    if (data.traced != null) { traced = true; stats.traceMs = Math.round(data.traced); return; }
    busy = false; stats.lightMs = Math.round(data.ms); stats.runs = (stats.runs || 0) + 1;
    volume().image.data = data.out; tex.needsUpdate = true; fresh = true;
  };
  grid = solids(); stats.solidsMs = Math.round(performance.now() - t0);
  w.postMessage({ grid });
}

// Each frame: ask for the light again once the sun, the sky's colour or the water has moved enough to see, while the
// camera is near. Coming back to the block after a while elsewhere, the old light is dropped and the new eases in.
export function updateBounce() {
  if (!LOOK) return;
  const active = blockView(), t = performance.now(), dt = Math.min(0.1, (t - clock) / 1000); clock = t;
  if (!active) { fresh = false; last = null; uBounce.value = 0; return; }
  uBounce.value = Math.min(1, Math.max(0, uBounce.value + (fresh ? dt : -dt) / 0.6));
  if (!traced || busy) return;
  const s = sunNow(), wetN = wetCount();
  if (last && last.dir.dot(s.dir) > 0.99985 && near(last.sun, s.sun) && near(last.sky, s.sky) && Math.abs(wetN - last.wetN) < 12) return;
  busy = true; last = { dir: s.dir.clone(), sun: s.sun, sky: s.sky, wetN };
  const { n, x0, z0 } = grid, wet = new Uint8Array(n * n);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) { const c = cellAt(x0 + (i + 0.5) * DX, z0 + (j + 0.5) * DX); if (c >= 0 && S.h[c] > 0.05) wet[k] = 1; }
  worker.postMessage({ dir: s.dir.toArray(), sun: s.sun, sky: s.sky, wet });
}
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.03 * Math.max(0.2, v));
let wetAt = 0, wetLast = 0;
function wetCount() {
  const t = performance.now(); if (t - wetAt < 500) return wetLast; wetAt = t; let m = 0;
  for (let x = BOX.x0 + 2.5; x < BOX.x1; x += 5) for (let z = BOX.z0 + 2.5; z < BOX.z1; z += 5) { const c = cellAt(x, z); if (c >= 0 && S.h[c] > 0.05) m++; }
  return (wetLast = m);
}
