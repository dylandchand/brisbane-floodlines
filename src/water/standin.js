// What street water mirrors where it has no mirror pass: phones, the lowest quality level, the first seconds of an early walk,
// and water that stands off the mirror's plane. Mirroring only the sky, and that faintly, it read as wet dirt (29 Dec 2026).
// One small picture of the city, a texel to a model cell: the colour of what stands there and how high its top is. The
// reflected ray is followed out over it in a few growing steps; where it runs into something it shows that wall, lit roughly
// as the hour lights it, and where it gets clear, the sky. A stand-in, not a mirror: no windows or people, walls as blocks.
//   RGB  √ of the colour, linear light: a building's wall, a crown's leaves, a deck's concrete, else the ground
//   A    √ of the top's height over LOW, as a share of SPAN (steps of 30 cm at a shopfront, 2 m on a tall tower)
import * as THREE from "three/webgpu";
import { Fn, vec2, vec3, float, uniform, texture, dot, smoothstep, mix, fract, step, max, If, select } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { W, cellX, cellZ, groundCell } from "../world/layout.js";
import { city, topAt, wallColour } from "../world/city.js";
import { deckDiscs } from "../world/bridges.js";
import { treesNear } from "../world/props.js";
import { scene } from "../render/engine.js";
import { uNight, sunNow, weatherNow } from "../render/sky.js";
import { noise1 } from "./noise.js";
import { lastSeen } from "./lastview.js";
import { whole } from "../world/pace.js";

const LOW = -5, SPAN = 275;
let tex = null, tops = null, roofs = null;
const uCell = uniform(5), uGrid = uniform(new THREE.Vector2(1, 1));
const root = v => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, v))));

// The picture, blank until the city stands (the water is built before it): before the water's materials, which read it.
export function openStandin() {
  if (tex?.image.width === S.NX && tex.image.height === S.NY) return;
  tex?.dispose();
  tex = new THREE.DataTexture(new Uint8Array(S.NX * S.NY * 4), S.NX, S.NY, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  uCell.value = S.DX; uGrid.value.set(S.NX, S.NY);
}
export const fillStandin = () => whole(standinPieces());
export function* standinPieces() {
  openStandin();
  const { NX, NY, DX } = S, n = NX * NY, top = new Float32Array(n), d = tex.image.data, D = city.data;
  const put = (c, y, r, g, b) => { if (y <= top[c]) return; top[c] = y; d[c * 4] = root(r); d[c * 4 + 1] = root(g); d[c * 4 + 2] = root(b); };
  for (let c = 0; c < n; c++) { if (c % NX === 0) yield;
    top[c] = -1e9;
    const k = S.kind[c]; put(c, groundCell(c) * W.vex, ...(k === KIND.PARK ? [0.07, 0.1, 0.045] : k === KIND.ROAD || k === KIND.CHANNEL ? [0.09, 0.09, 0.09] : [0.24, 0.23, 0.2]));
  }
  for (const hs of S.houses) { yield;
    const b = D && hs.b != null ? D.buildings[hs.b] : null;
    let col = [0.5, 0.46, 0.4];
    if (b) { const { wall, glass } = wallColour(hs.b); col = [wall.r, wall.g, wall.b].map(v => v * (1 - glass * 0.6) + 0.06 * glass); }
    for (const c of hs.cells) put(c, b ? b.base * W.vex + topAt(hs.b, (c % NX + 0.5) * DX, (((c / NX) | 0) + 0.5) * DX) : groundCell(c) * W.vex + 5, ...col);
  }
  roofs = top.slice();                               // buildings and ground alone, before crowns and decks
  const stamp = (x, z, r, y, col, river) => {
    const u = x / DX + (NX - 1) / 2, v = z / DX + (NY - 1) / 2, q = Math.max(0.6, r / DX);
    for (let j = Math.max(0, Math.ceil(v - q)); j <= Math.min(NY - 1, v + q); j++) for (let i = Math.max(0, Math.ceil(u - q)); i <= Math.min(NX - 1, u + q); i++)
      if ((i - u) ** 2 + (j - v) ** 2 <= q * q && (river || S.kind[j * NX + i] !== KIND.CHANNEL)) put(j * NX + i, y, ...col);
  };
  for (const t of treesNear(0, 0, 1e4) || []) { yield; for (const [x, y, z, r, ry] of t.crown || []) stamp(x, z, r * 0.8, y + ry * 0.7, [0.06, 0.1, 0.03], true); }
  // (Decks over land only: a bridge over the river as a solid wall down to the water would shut off everything behind it.)
  const hx = NX * DX / 2, hz = NY * DX / 2;
  yield; if (S.scene === "cbd") for (const [x, z, r, y] of deckDiscs(-hx, -hz, hx, hz)) stamp(x, z, r, y + 1.6, [0.255, 0.3, 0.245], false);   // (a shade green, which is how what is open underneath is told from a wall)
  yield; for (let c = 0; c < n; c++) d[c * 4 + 3] = root((top[c] - LOW) / SPAN);
  tex.needsUpdate = true; tops = top;
}
// How high the top of what stands at (x, z) is, world y (the ground where nothing does).
export function topOver(x, z, of = tops) {
  const i = Math.round(x / S.DX + (S.NX - 1) / 2), j = Math.round(z / S.DX + (S.NY - 1) / 2);
  return of?.length === S.NX * S.NY && i >= 0 && j >= 0 && i < S.NX && j < S.NY ? of[j * S.NX + i] : -Infinity;
}
// Whether a building stands between a point and the camera.
export function behindRoof([x, y, z], cam) {
  const dx = cam.x - x, dy = cam.y - y, dz = cam.z - z, L = Math.hypot(dx, dz), up = dy / Math.max(L, 1);
  for (let t = 5; t < Math.min(L, 420); t += t < 80 ? 4 : 8) { const h = y + up * t; if (h > 270) return false; if (topOver(x + dx / L * t, z + dz / L * t, roofs) > h + 1) return true; }
  return false;
}

// TSL: how much of a light h m over the water at xz `to` can be seen from p (world xz, height y): none with a building between. Crowns,
// which are open underneath and between their leaves, let it through (told by their green); so does the last of the way, as lamps stand near walls.
export const clearTo = (p, y) => (to, h) => {
  const left = float(1).toVar();
  for (const f of [0.18, 0.34, 0.5, 0.66, 0.82]) {
    const s = texture(tex, mix(p, to, f).div(uCell).add(uGrid.mul(0.5)).div(uGrid)).level(0).toVar();
    left.mulAssign(smoothstep(1, 3.5, s.a.mul(s.a).mul(SPAN).add(LOW).sub(y).sub(h * f)).mul(step(s.g, s.r.mul(1.12))).oneMinus());
  }
  return left;
};

// The light on a wall that faces the sun, and on one that doesn't; the sky low down and overhead.
const V = () => new THREE.Vector3(), uLit = uniform(V()), uShade = uniform(V()), uToSun = uniform(new THREE.Vector2(0, 1)), uHaze = uniform(V()), uTop = uniform(V());
let at = -1;
const tick = () => {
  const now = performance.now(); if (now - at < 200) return; at = now;
  const { dir, sun, sky } = sunNow(), night = uNight.value, cloud = weatherNow().cloud, f = scene.fog.color, l = Math.hypot(dir.x, dir.z) || 1;
  uToSun.value.set(dir.x / l, dir.z / l);
  uShade.value.fromArray(sky).multiplyScalar(0.3);
  uLit.value.fromArray(sun).multiplyScalar(0.2 * Math.min(1, l) * (1 - night));
  // After dark street water takes a dull warm share of the sky, paler toward the skyline.
  const lum = f.r * 0.2126 + f.g * 0.7152 + f.b * 0.0722, dull = 0.8 * night, dim = 1 - 0.55 * night;
  uHaze.value.set(f.r + (1.17 * lum - f.r) * dull, f.g + (0.99 * lum - f.g) * dull, f.b + (0.78 * lum - f.b) * dull).multiplyScalar(dim);
  const k = Math.max(cloud, night), t = (c, v) => c * (v + (0.8 - v) * k) * (1 - 0.55 * night);
  uTop.value.set(t(uHaze.value.x, 0.36), t(uHaze.value.y, 0.52), t(uHaze.value.z, 0.8));
};
uShade.onRenderUpdate(tick);

// TSL: the sky by how high you look (the sine of the angle), as the water mirrors it.
export const skyIn = up => mix(uHaze, uTop, smoothstep(0, 0.75, up));

const STEPS = [4, 7, 11.5, 18, 28, 43, 66, 102, 160];
// TSL: the colour seen from p (world xz) at height y along d (unit, going up). fine: every step (computers); phones take every other.
// Where the ray meets a wall is worked out between the step before and the one that found it, so windows and roof lines sit on
// the wall, not a step behind it; a ripple smears what is far off, so a far roof line is softer. Lit windows are noise read off
// the wall, drawn out down it as ripples draw a light: cells of 4 m showed as pale paving in the water (30 Dec 2026).
// last: take what it meets from the picture just drawn, where that shows it (lastview.js).
export function standin(p, y, d, fine = true, last = false) {
  return Fn(() => {
    const run = d.xz.length().max(1e-3).toVar(), way = d.xz.div(run).toVar(), rise = d.y.div(run).toVar();
    const seen = vec3(0).toVar(), left = float(1).toVar(), light = uShade.add(uLit.mul(dot(way.negate(), uToSun).max(0))).toVar();
    const was = float(-3).toVar(), lo = float(0).toVar(), hi = float(0).toVar(); let from = 0;
    for (const t of STEPS.filter((_, k) => fine || k % 2 === 1 || k === 8)) {
      const q = p.add(way.mul(t)), up = rise.mul(t), s = texture(tex, q.div(uCell).add(uGrid.mul(0.5)).div(uGrid)).level(0).toVar();
      const over = s.a.mul(s.a).mul(SPAN).add(LOW).sub(y).sub(up).toVar();
      // (Close by, what hangs over the street, a crown or a deck, is open underneath; a wall isn't, or a low look at the water before a
      // shop went on through it to the sky, and on phones, which look less often on the way, the street lay white.)
      const hit = smoothstep(-0.6 - t * 0.045, 0.9 + t * 0.055, over).mul(t < 25 ? max(smoothstep(1.4, 2.8, up), step(s.g, s.r.mul(1.055))) : float(1)).mul(left).toVar();
      const met = mix(float(from), float(t), was.negate().div(over.sub(was).max(0.5)).clamp(0, 1)), h = rise.mul(met).toVar();
      const storey = fract(h.div(3.6)), glassy = smoothstep(0.25, 0.45, storey).mul(smoothstep(0.85, 1, storey).oneMinus()).mul(t < 90 ? 0.28 : 0.1);
      const at = p.add(way.mul(met)), lamp = smoothstep(0.12, 0.62, noise1(vec2(at.x.sub(at.y.mul(0.6)).mul(0.42), h.mul(0.09).add(at.y.mul(0.05))))).mul(uNight).mul(0.075);
      const wall = s.rgb.mul(s.rgb).mul(light).mul(glassy.oneMinus()).mul(smoothstep(0, 9, h).mul(0.35).add(0.65)).add(vec3(1, 0.76, 0.48).mul(lamp));
      seen.addAssign(mix(wall, uHaze, Math.min(0.5, t / 400)).mul(hit)); left.subAssign(hit); was.assign(over);
      const before = from;   // (an If's body is written once the loop is over: `from` itself would be the last step's)
      if (last) If(hi.equal(0).and(hit.greaterThan(0.3)), () => { lo.assign(before); hi.assign(t); });
      from = t;
    }
    // Past the last step a low ray meets the city further off, or the far bank's trees, before it meets the sky.
    const far = smoothstep(0.03, 0.17, d.y).oneMinus().mul(0.62);
    const all = seen.add(mix(skyIn(d.y), uHaze.mul(vec3(0.36, 0.4, 0.4)), far).mul(left)), seenAt = () => {
      // Homing in on the wall: a wall found only somewhere between two steps put what is on it too high or too low, by more the
      // higher the ray, and an awning's edge bent in a curve.
      for (let k = fine ? 3 : 4; k > 0; k--) {
        const mid = lo.add(hi).mul(0.5).toVar(), top = texture(tex, p.add(way.mul(mid)).div(uCell).add(uGrid.mul(0.5)).div(uGrid)).level(0).a.toVar(), inside = top.mul(top).mul(SPAN).add(LOW).sub(y).greaterThan(rise.mul(mid));
        hi.assign(select(inside, mid, hi)); lo.assign(select(inside, lo, mid));
      }
      return lastSeen(vec3(p.x, y, p.y), vec3(way.x, rise, way.y), select(hi.greaterThan(0), left.oneMinus().div(lo.add(hi).mul(0.5).max(1.5)), 0));
    }, pic = last ? seenAt() : null;
    if (!pic) return all;
    const got = pic.toVar();
    return mix(all, got.rgb, got.a);
  })();
}
