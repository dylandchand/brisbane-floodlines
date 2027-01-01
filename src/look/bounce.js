// Bounced light for the street look, over the whole CBD. The city's fill light is one hemisphere the same everywhere: a
// street between towers gets as much sky as a park, and a sunlit wall lights nothing across from it, so shade is flat and
// blue. Here the fill is worked out per place (light-gpu.js): how much sky a point can see and from which side, and the
// sunlight that comes back off walls, paving and leaves, in their colours. It replaces the hemisphere light for every lit
// material at once, through the hemisphere light's own node, so nothing opts in one by one.
//
// Why live and not shipped: a file of how much sky each street point sees is the easy half, and it would be a download; the
// sunlight coming back changes with the hour and needs the rays traced here anyway, and tracing them gives the sky for free.
import * as THREE from "three/webgpu";
import { vec3, vec4, float, uniform, If, texture3D, positionWorld, normalWorld, normalWorldGeometry, max, min, mix, clamp, fract, smoothstep, roughness } from "three/tsl";
import { S } from "../sim/solver.js";
import { city } from "../world/city.js";
import { sunNow, uNight, uFair } from "../render/sky.js";
import { camera, isLite } from "../render/engine.js";
import { LOOK, uLook, lookView } from "./block.js";
import { loadMaterials } from "./materials.js";
import { CELL, citySolids, wetBits } from "./solids.js";
import { NEAR, FAR, atlasSize, lightGpu } from "./light-gpu.js";

// uBounce: 0 until there is light to show. uBox: the square of the near grid that may be read (world x0, z0, x1, z1).
export const uBounce = uniform(0), uGain = uniform(1.9), uFill = uniform(1.8);
// After dark, the least light a shaded street gets: the share of the open dusk's own light, and of the sky's glow.
export const uDuskFill = uniform(1.2), uDuskSky = uniform(0.6);
const uBox = uniform(new THREE.Vector4()), uNear = uniform(0), uTint = uniform(new THREE.Vector3(1, 1, 1)), uOrg = uniform(new THREE.Vector2());
const EDGE = 20;                          // m over which the near grid gives way to the far one, inside its square
let tex = null, gpu = null, job = null, grid = null, clock = 0, stats = {}, run = 0;
export const bounceGpu = () => gpu;        // for console checks
export const bounceStats = () => ({ ...stats, on: uBounce.value, near: uNear.value, box: uBox.value.toArray(), gpu: gpu && { ...gpu.stats } });

function volume() {
  const { w, h, d } = atlasSize(S.NX * S.DX / CELL, S.NY * S.DX / CELL);
  // The sample's materials are built with whatever texture there is and never read it (uBounce stays 0). A new size there freed
  // the CBD's in the middle of a frame that was still drawing with it.
  if (tex && (S.scene !== "cbd" || (tex.image.width === w && tex.image.depth === d))) return tex;
  const old = tex; if (old) setTimeout(() => old.dispose(), 1000);
  tex = new THREE.Storage3DTexture(w, h, d);
  Object.assign(tex, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  return tex;
}

// The hemisphere light in the look: sky by how much of it is seen, plus the bounce. Also leaves `blockSky` on the build
// context (the share of the open sky's light), for the sky environment's diffuse light (below).
class StreetHemisphereNode extends THREE.HemisphereLightNode {
  static get type() { return "StreetHemisphereNode"; }
  setup(builder) {
    if (!LOOK) return super.setup(builder);
    const w = normalWorld.dot(this.lightDirectionNode).mul(0.5).add(0.5);
    const open = mix(this.groundColorNode, this.colorNode, w);
    const E = vec3(open).toVar(), seen = float(1).toVar();
    // Leaves and bark keep half the plain light: light passes through leaves, and a crown already shades its own inside.
    // (Nothing beyond the tile: the backdrop keeps the plain light.)
    const inTile = positionWorld.xz.abs().sub(vec3(S.NX, S.NY, 0).xy.mul(S.DX / 2)).add(2);
    const k = uLook.mul(uBounce).mul(builder.material?.userData.blockSoft ? 0.45 : 1).mul(smoothstep(0, 4, max(inTile.x, inTile.y)).oneMinus()).toVar();
    If(k.greaterThan(0.001), () => {
      const { w: aw, h: ah, d: ad } = atlasSize(S.NX * S.DX / CELL, S.NY * S.DX / CELL), T = volume();
      const read = (u, y, v) => texture3D(T, vec3(u.div(aw), y.div(ah), v.div(ad))).level(0);
      // Read a metre and a bit out from the surface, off the wall it lies on.
      const q = positionWorld.add(normalWorldGeometry.mul(1.4)).toVar(), n = normalWorld;
      const cell = q.xz.sub(uOrg).div(CELL).toVar();
      const e = min(min(q.x.sub(uBox.x), uBox.z.sub(q.x)), min(q.z.sub(uBox.y), uBox.w.sub(q.z)));
      const kn = smoothstep(CELL, EDGE + CELL, e).mul(uNear).toVar();
      const a = vec4(0).toVar(), b = vec3(0).toVar(), d = vec3(0).toVar();
      const add = (G, u, v, first, part) => {     // one grid's light, its levels standing on the smoothed ground
        const y = clamp(q.y.sub(read(u, float(first + 2 * G.ny + 0.5), v).w).sub(G.y0).div(G.dy), 0, G.ny - 1).add(first + 0.5).toVar();
        a.addAssign(read(u, y, v).mul(part)); b.addAssign(read(u, y.add(G.ny), v).rgb.mul(part)); d.addAssign(read(u, y.add(2 * G.ny), v).xyz.mul(part));
      };
      If(kn.greaterThan(0.002), () => { const f = fract(cell.sub(0.5).div(NEAR.n)).mul(NEAR.n).add(1.5).toVar(); add(NEAR, f.x, f.y, 0, kn); });
      If(kn.lessThan(0.998), () => {
        const g = cell.div(FAR.step).toVar(), nx = S.NX * S.DX / CELL / FAR.step, nz = S.NY * S.DX / CELL / FAR.step;
        add(FAR, clamp(g.x, 0.5, nx - 0.5), clamp(g.y, 0.5, nz - 0.5), 3 * NEAR.ny, kn.oneMinus());
      });
      // (Never quite dark: under a wide deck or deep in a lane the eye opens up, which one exposure for the frame can't do.)
      const v0 = clamp(a.x.add(a.yzw.dot(n).mul(2 / 3)), 0, 1), v = v0.add(v0.oneMinus().pow(4).mul(0.16)).toVar();
      const lit = b.mul(uTint).mul(Math.PI).mul(max(d.dot(n).mul(2 / 3).add(1), 0.12)).mul(uGain);
      E.assign(mix(open, this.colorNode.mul(mix(vec3(1, 0.985, 0.95), vec3(1.085, 0.985, 0.865), uFair)).mul(v).mul(uFill).add(lit), k));
      E.assign(max(E, open.mul(uNight).mul(uDuskFill)));   // after dark the city's own glow gets in everywhere: under a viaduct it was plain black
      // Against what an open field would see facing the same way.
      seen.assign(mix(float(1), max(clamp(v.div(max(n.y.mul(0.5).add(0.5), 0.15)), 0, 1), uNight.mul(uDuskSky)), k));
      // What faces down got the open sky's whole share from the little v is lifted by: in a shaded street people's hems were white lines and
      // their chins glowed. On them it is held to the sky overhead.
      if (builder.material?.userData.person) seen.mulAssign(mix(float(1), clamp(a.x.add(a.z.mul(2 / 3)), 0.1, 1), clamp(n.y.negate().mul(2), 0, 1).mul(k)));
    });
    // Silty water in the full light of a sunlit wall was as bright as the paving: it takes less the more there is.
    if (builder.material?.userData.blockMirror) E.divAssign(E.dot(vec3(0.2126, 0.7152, 0.0722)).mul(k).mul(0.5).add(1));
    builder.context.irradiance.addAssign(E);
    builder.context.blockSky = seen;
  }
}
THREE.HemisphereLight.registerNode(StreetHemisphereNode);
// The sky environment's diffuse light goes through the same share of sky (its reflections are left alone), and water,
// which mirrors the street by its own pass, reflects the plain sky only where sky is seen.
const indirect = THREE.PhysicalLightingModel.prototype.indirect;
THREE.PhysicalLightingModel.prototype.indirect = function (builder) {
  const c = builder.context;
  if (c.blockSky) {
    // (Under a blue sky a little of the blue goes too: the eye sees shade as grey, and white shopfronts in it were pale blue.)
    if (c.iblIrradiance) c.iblIrradiance.mulAssign(vec3(c.blockSky).mul(mix(vec3(1), vec3(1.1, 0.99, 0.88), uFair.mul(uLook))));
    const u = builder.material?.userData;
    if (u?.blockMirror) c.radiance.mulAssign(c.blockSky);
    // Dark paint, asphalt and steel in the shade read as navy: what they gave back was the whole deep blue sky, seen or not. In the look a
    // dull surface gives back only the sky it can see, and nearer grey.
    else if (!builder.material?.envNode) {
      const day = uLook.mul(uNight.mul(0.8).oneMinus()).toVar();
      c.radiance.assign(mix(c.radiance, vec3(1.02, 1, 0.97).mul(c.radiance.dot(vec3(0.2126, 0.7152, 0.0722))), day.mul(0.85)).mul(mix(float(1), c.blockSky.clamp(0.4, 1), smoothstep(0.3, 0.55, roughness).mul(day).mul(0.6))));
    }
    // Glass mirrors a sky the scene draws a deep blue, and over dark panes it read as navy paint: nearer grey in the look.
    if (u?.glassShare) c.radiance.assign(mix(c.radiance, vec3(0.94, 1, 1.05).mul(c.radiance.dot(vec3(0.2126, 0.7152, 0.0722))), uLook.mul(u.glassNear ? mix(float(0.7), float(0.15), u.glassNear) : 0.7)));
  }
  return indirect.call(this, builder);
};

// The share of the sky seen from a point, 0 … 1, as flat ground there is lit by it: twelve ways out to 60 m over the same grid, the leaves of a
// crown stopping about half. Under a deck, none. (1 until the grid is in.)
export function skyAbove(x, y, z) {
  if (!grid) return 1;
  const { nx, nz, x0, z0, geo } = grid, bits = new Uint32Array(geo.buffer), cell = (X, Z) => { const i = Math.floor((X - x0) / CELL), j = Math.floor((Z - z0) / CELL); return i < 0 || j < 0 || i >= nx || j >= nz ? -1 : j * nx + i; };
  const own = cell(x, z); if (own >= 0 && geo[own * 4 + 2] < 1e4 && geo[own * 4 + 2] > y) return 0;
  let sum = 0;
  for (let a = 0; a < 12; a++) {
    const cx = Math.cos(a * Math.PI / 6), cz = Math.sin(a * Math.PI / 6); let solid = 0, leaf = 0;      // tangents of the highest of each
    for (let r = 1.25; r < 60; r += CELL) {
      const k = cell(x + r * cx, z + r * cz); if (k < 0) break;
      solid = Math.max(solid, (geo[k * 4 + 1] - y) / r);
      const b = bits[k * 4 + 3]; if (b) leaf = Math.max(leaf, (geo[k * 4] + (b >> 16 & 255) / 4 - y) / r);
    }
    const s = 1 / (1 + solid * solid); sum += leaf > solid ? (s + 1 / (1 + leaf * leaf)) / 2 : s;
  }
  return sum / 12;
}

// Whether the sun (toward d) reaches a point, 0 … 1, along its ray over the same grid; each cell of leaves stops a quarter. Inside a building, -1.
export function sunOn(x, y, z, d) {
  if (!grid) return 1;
  const { nx, nz, x0, z0, geo } = grid, bits = new Uint32Array(geo.buffer), flat = Math.max(Math.hypot(d.x, d.z), 1e-3), ux = d.x / flat, uz = d.z / flat, rise = d.y / flat;
  let through = 1;
  for (let r = 0; r < 400; r += CELL) {
    const i = Math.floor((x + r * ux - x0) / CELL), j = Math.floor((z + r * uz - z0) / CELL); if (i < 0 || j < 0 || i >= nx || j >= nz) break;
    const k = (j * nx + i) * 4, h = y + r * rise;
    if (geo[k + 1] > h) return r ? 0 : -1;
    if (h > geo[k + 2] - rise * CELL && h < geo[k + 2] + 1.6) return 0;
    const b = bits[k + 3]; if (b && h > geo[k] + (b >> 8 & 255) / 4 && h < geo[k] + (b >> 16 & 255) / 4) through *= 0.75;
  }
  return through;
}

// ---- what is worked out when ----
let wanted = false;
// The world was built (again): forget the old light. The new is worked out once the first view is ready (startLook).
export function buildBounce() {
  run++; gpu?.dispose(); gpu = null; job = null; grid = null; uBounce.value = uNear.value = 0;
  if (wanted) startLook();
}
export function startLook() {
  wanted = true;
  if (!LOOK || job || S.scene !== "cbd" || !city.data) return;
  loadMaterials();
  job = work(run);
}
// Each frame: the next piece of work. Nothing is done at the lite level, nor from the map once the tile's light has been
// worked out the first time (so it is there when somebody walks in).
export function updateBounce() {
  if (!LOOK) return;
  const t = performance.now(), low = lookView();
  dt = Math.min(0.1, (t - clock) / 1000); clock = t; near = low;
  const s = sunNow(), turned = prev.distanceTo(s.dir);
  // Over 5° in a frame: the clock was moved. Less: how fast the sun is going (radians a second of ours, smoothed).
  if (turned > 0.09) { leapt = true; pace.set(0, 0, 0); } else if (dt > 0) pace.lerp(_v.subVectors(s.dir, prev).divideScalar(dt), Math.min(1, dt * 4));
  prev.copy(s.dir);
  if (!job || isLite()) return;
  if (job.next().done) job = null;
  gpu?.submit();
}
let dt = 0, near = false, leapt = false;
const prev = new THREE.Vector3(), pace = new THREE.Vector3(), _v = new THREE.Vector3();
// Playing fast (over about 1° a second: ten minutes a second is 2.5°), a whole relighting took 2–5 s, and by then the sun
// had moved 5–12° on. Then the light round the walker goes first (INNER: 160 m square, the lowest levels), worked
// out for where the sun will be when it shows, twice a second; the rest follows in slices (the near square's far parts, then the
// tile). Once the clock slows or stops, one whole relighting puts everything right.
const FAST = 0.017, INNER = { n: 64, ny: 7 };
const seconds = function* (s, f) { for (let t = 0; t < 1;) { t = Math.min(1, t + dt / s); f(t); yield; } };
const eased = t => t * t * (3 - 2 * t);
// Probes a second (about 0.22 µs of a fast card's time each): the near grid in under two seconds. `hurry`: after a jump (a
// scrub, a walk begun somewhere new), not while a flood plays fast.
const RATE = 160e3;
const share = hurry => Math.max(256, Math.round(RATE * (hurry ? 5 : 1) * Math.min(dt, 0.034)));

function* work(me) {
  grid = yield* citySolids();
  Object.assign(stats, { solidsMs: grid.ms, crowns: grid.crowns, lids: grid.lids });
  uOrg.value.set(grid.x0, grid.z0);
  let made = null;
  lightGpu(grid, volume()).then(g => { if (me === run) made = g; else g.dispose(); }, e => { console.warn("bounced light:", e.message); made = false; });
  while (made === null) yield;
  if (!made) return;
  gpu = made;
  const bits = wetBits(), old = bits.slice(), box = uBox.value, all = NEAR.n * NEAR.n * NEAR.ny;
  let L = null, at = null, wetClock = 0;
  const traceAll = function* (r, n, hurry, blank) { for (let k = 0; k < n;) { const c = Math.min(n - k, share(hurry)); gpu.trace(r, k, c, L, uNear.value > 0.99 ? box.toArray() : null, blank); k += c; yield; } };
  const farPass = (hurry, blank) => traceAll(null, gpu.farN, hurry, blank);
  const nearPass = hurry => traceAll({ ...at, sx: NEAR.n, sz: NEAR.n }, all, hurry, false);
  const sunPass = function* () { gpu.wet(bits); old.set(bits); const n = gpu.cells, c = Math.ceil(n / 6); for (let k = 0; k < n; k += c) { gpu.sunMap(k, Math.min(c, n - k), L); yield; } };
  let took = 0.5, rest = 0, stale = false;                // the last fast round's seconds, how far the slices have come, whether any was made
  const fastRound = function* () {
    const t0 = performance.now(), i0 = at.x + (NEAR.n - INNER.n) / 2, j0 = at.z + (NEAR.n - INNER.n) / 2;
    L = now(Math.min(1.2, took * 0.9)); wetBits(bits); gpu.wet(bits); old.set(bits);
    // The sun's map only for the rows of cells the square's rays reach.
    const a = Math.max(0, j0 - 48) * grid.nx, n = Math.min(grid.nz, j0 + INNER.n + 48) * grid.nx - a, c = Math.ceil(n / 2);
    for (let k = 0; k < n; k += c) { gpu.sunMap(a + k, Math.min(c, n - k), L); yield; }
    yield* traceAll({ x: i0, z: j0, sx: INNER.n, sz: INNER.n, ny: INNER.ny }, INNER.n * INNER.n * INNER.ny, false, false);
    const tile = rest >= all, end = tile ? all + gpu.farN : all;
    for (let k = 0; k < 5 && rest < end; k++) { const q = tile ? rest - all : rest, m = Math.min(end - rest, share(false)); gpu.trace(tile ? null : { ...at, sx: NEAR.n, sz: NEAR.n }, q, m, L, uNear.value > 0.99 ? box.toArray() : null, false); rest += m; yield; }
    if (rest >= all + gpu.farN) rest = 0;
    const was = uTint.value.toArray();
    yield* seconds(0.2, t => { gpu.show(true, t); if (tile) gpu.show(false, t); uTint.value.set(...was.map(v => v + (1 - v) * t)); });
    gpu.keep(true); if (tile) gpu.keep(false);
    stats.lit = L.dir; stale = true; took = (performance.now() - t0) / 1000; stats.fastMs = Math.round(took * 1000); stats.fast = (stats.fast || 0) + 1; yield;
  };
  const boxOf = o => [grid.x0 + Math.max(0, o.x) * CELL, grid.z0 + Math.max(0, o.z) * CELL, grid.x0 + Math.min(grid.nx, o.x + NEAR.n) * CELL, grid.z0 + Math.min(grid.nz, o.z + NEAR.n) * CELL];
  const slide = function* (to, s) { const a = box.toArray(); yield* seconds(s, t => box.set(...a.map((v, i) => v + (to[i] - v) * t))); };
  // Colours follow a change of light at once, before the new light has been worked out: the bounce is scaled by how much
  // brighter or dimmer the sun and sky now are.
  const tint = t => { const s = sunNow(), w = i => (s.sun[i] + s.sky[i]) / Math.max(1e-3, L.sun[i] + L.sky[i]); uTint.value.set(...[0, 1, 2].map(i => 1 + (Math.min(1.5, w(i)) - 1) * (t ?? 1))); };
  const now = (ahead = 0) => { const s = sunNow(); return { dir: (ahead ? _v.copy(s.dir).addScaledVector(pace, ahead).normalize() : s.dir).toArray(), sun: s.sun, sky: s.sky }; };
  const moved = () => {                                   // how much the light has changed: 0, 1 (a little), 2 (a jump)
    const s = now(), d = s.dir[0] * L.dir[0] + s.dir[1] * L.dir[1] + s.dir[2] * L.dir[2], off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i]) / Math.max(0.2, v)));
    const c = Math.max(off(s.sun, L.sun), off(s.sky, L.sky));
    if (leapt && (d < 0.985 || c > 0.3)) return 2;
    if (d < 0.99985 || c > 0.03 || (stale && pace.length() < FAST)) return 1;
    if (clock - wetClock > 700) { wetClock = clock; wetBits(bits); let n = 0; for (let k = 0; k < bits.length; k++) for (let x = bits[k] ^ old[k]; x; x &= x - 1) n++; if (n > 60) return 1; }
    return 0;
  };

  // The tile's light, for the first time: three passes, a bounce each.
  L = now(); wetBits(bits); yield* sunPass();
  for (let k = 0; k < 3; k++) { yield* farPass(near, k === 0); gpu.show(false, 1); gpu.keep(false); yield; }
  stats.ready = Math.round(performance.now());
  let on = false;
  for (;;) {
    if (!near && on) { uNear.value = 0; at = null; }       // up on the map: the near square is dropped (nothing shows it)
    if (!near && !on) { on = true; uBounce.value = 1; }
    if (!near) { yield; continue; }
    if (!on) { on = true; yield* seconds(0.6, t => { uBounce.value = t; }); }
    tint();
    // The near square follows the walker, in steps of 25 m.
    const p = camera.position, ox = Math.round((p.x - grid.x0) / CELL) - NEAR.n / 2, oz = Math.round((p.z - grid.z0) / CELL) - NEAR.n / 2;
    const mx = at ? ox - at.x : 1e9, mz = at ? oz - at.z : 1e9;
    const how = moved(), fast = pace.length() > FAST && !leapt;
    if (fast && how === 1 && at && Math.abs(mx) < 20 && Math.abs(mz) < 20) { yield* fastRound(); continue; }
    if (how === 2 || (how && at && Math.abs(mx) < 20 && Math.abs(mz) < 20)) {
      // The light has changed: the sun's map, the tile and the square again, then across from the old to the new.
      const jump = how === 2; stats.relit = (stats.relit || 0) + 1; leapt = false;
      const tile = jump || stale || stats.relit % 2 === 0; // the tile's grid every other time while the sun moves along
      stale = false; rest = 0;
      const t0 = performance.now(); L = now(); const was = uTint.value.toArray(); wetBits(bits);
      yield* sunPass(); if (tile) yield* farPass(jump, false);
      if (jump) { gpu.show(false, 1); gpu.keep(false); yield; yield* farPass(jump, false); }
      if (at) yield* nearPass(jump);
      yield* seconds(jump ? 0.25 : 0.5, t => { const k = eased(t); if (tile) gpu.show(false, k); if (at) gpu.show(true, k); uTint.value.set(...was.map(v => v + (1 - v) * k)); });
      if (tile) gpu.keep(false); if (at) gpu.keep(true);
      stats.lit = L.dir; stats.lightMs = Math.round(performance.now() - t0); yield;
    } else if (Math.abs(mx) >= 10 || Math.abs(mz) >= 10) {
      const to = { x: ox, z: oz }, t0 = performance.now(), next = boxOf(to); stats.moves = (stats.moves || 0) + 1;
      if (Math.abs(mx) > 64 || Math.abs(mz) > 64) {        // somewhere new: all of it
        const u = uNear.value; if (u) yield* seconds(0.2, t => { uNear.value = u * (1 - t); });
        at = to; yield* nearPass(true);
        gpu.show(true, 1); gpu.keep(true); box.set(...next); yield;
        yield* seconds(0.5, t => { uNear.value = eased(t); });
      } else {                                             // the rows it gains, once the rows they replace have faded out
        const a = boxOf(at); yield* slide([Math.max(a[0], next[0]), Math.max(a[1], next[1]), Math.min(a[2], next[2]), Math.min(a[3], next[3])], 0.3);
        const n = NEAR.n, ax = Math.abs(mx), az = Math.abs(mz), xs = mx > 0 ? to.x + n - ax : to.x, zs = mz > 0 ? to.z + n - az : to.z;
        at = to;
        if (ax) yield* traceAll({ x: xs, z: to.z, sx: ax, sz: n }, ax * n * NEAR.ny, false, false);
        if (az) yield* traceAll({ x: mx > 0 ? to.x : to.x + ax, z: zs, sx: n - ax, sz: az }, (n - ax) * az * NEAR.ny, false, false);
        gpu.show(true, 1); gpu.keep(true); yield;
        yield* slide(next, 0.5);
      }
      stats.moveMs = Math.round(performance.now() - t0);
    } else yield;
  }
}
