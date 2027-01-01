// Facade relief that a painted wall can't fake: vertical fins on curtain walls, spandrel bands that stand proud of
// the windows on banded towers and ribbon-window offices, and louvred plant screens round tower tops. Which building
// gets what is decided by city.js (`articulate`, rules by type, not a likeness of each building); this module only
// draws the lists it is handed, as three instanced meshes of boxes (one draw call each, plus shadows), dissolving
// with distance before thin boxes could shimmer. Scenery: the model never sees it.
//
//   fins    [x, z, ux, uz, nx, nz, y0, y1, width, depth, r, g, b]   a fin's foot on the wall, u along it, n out of it
//   bands   [x, z, ux, uz, nx, nz, length, y0, y1, depth, r, g, b]   a band's middle on the wall, n out of it
//   screens [x, z, ux, uz, nx, nz, length, y0, y1, r, g, b, lit]     a screen panel's middle, standing on the roof
// All in world metres.
import * as THREE from "three/webgpu";
import { attribute, positionLocal, positionGeometry, positionWorld, normalWorld, uniform, smoothstep, fract, fwidth, abs, mix, float, vec3 } from "three/tsl";
import { uNight } from "../render/sky.js";
import { quality } from "../render/engine.js";
import { uLens, hideBeyond, forgetFar } from "./farview.js";
import { groundAt } from "./layout.js";

const uEye = uniform(new THREE.Vector3());
let group = null;

// Thin boxes standing off a wall go before they could shimmer, by sinking into the wall rather than dithering away
// (alpha hashing kept the depth test from rejecting hidden pixels early and cost more than the boxes themselves).
// Each instance carries `sink` = (nx, nz, c, t): the wall's outward normal, the box's middle out from the wall and its
// thickness along the normal; `far` (0 near, 1 gone) moves every vertex to 5 cm behind the wall face.
export function sinkFar(far) {
  const s = attribute("sink", "vec4"), out = s.z.add(positionGeometry.z.mul(s.w)).add(0.05);
  return positionLocal.sub(vec3(s.x, 0, s.y).mul(out.mul(far)));
}
// Lists of boxes are cut into blocks, each its own instanced mesh with its own bounding sphere, so the
// camera and the near shadow map (320 m) skip the blocks they can't see; one mesh over the whole tile drew every box
// in every pass. `xz(e)` gives an entry's world x and z. The walls' relief and the balconies come in RELIEF_BLOCK: at 200 m square
// they were two of every three things a street view drew, and each costs the page's script the same however few boxes it holds.
export const RELIEF_BLOCK = () => (quality === "low" ? 200 : 400);
export function blocks(list, xz, size = 200) {
  const out = new Map();
  for (const e of list) {
    const [x, z] = xz(e), key = Math.floor(x / size) * 4096 + Math.floor(z / size);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(e);
  }
  return [...out.values()];
}
export function sinkAttr(geo, rows) {
  const a = new Float32Array(rows.length * 4);
  rows.forEach((r, i) => a.set(r, 4 * i));
  geo.setAttribute("sink", new THREE.InstancedBufferAttribute(a, 4));
}

// Phones (the low tier) hide fins and bands outright from where they start to sink (900 m): 177 draw calls and
// 0.8 M triangles at the phone's opening view for relief a tenth of a pixel wide on its screen.
export const PHONE_RELIEF = 900;
const GONE = 1300;
// What stands off a wall stops either side of a car park's entrance in it (doors.json `carparks`; `ox`, `oz`: the tile's half width and height).
export function openAt(rel, C, ox, oz) {
  const E = []; for (let k = 0; k < (C?.length || 0); k += 5) { const x = C[k] - ox, z = C[k + 1] - oz; E.push([x, z, C[k + 2], C[k + 3], C[k + 4] / 2 + 0.25, groundAt(x + C[k + 2], z + C[k + 3])]); }
  // The entrance's middle along the piece, from the piece's own; null: not on this wall, or not at its height.
  const on = ([x, z, nx, nz, , g], e, y0, y1) => e[4] * nx + e[5] * nz > 0.95 && Math.abs((e[0] - x) * nx + (e[1] - z) * nz) < 0.6 && y1 > g - 0.5 && y0 < g + 3.3 ? (x - e[0]) * e[2] + (z - e[1]) * e[3] : null;
  rel.fins = rel.fins.filter(e => !E.some(d => { const a = on(d, e, e[6], e[7]); return a !== null && Math.abs(a) < d[4]; }));
  for (const d of E) rel.bands = rel.bands.flatMap(e => {
    const a = on(d, e, e[7], e[8]), h = e[6] / 2; if (a === null || Math.abs(a) > h + d[4]) return [e];
    return [[-h, a - d[4]], [a + d[4], h]].filter(([p, q]) => q - p > 0.2).map(([p, q]) => [e[0] + e[2] * (p + q) / 2, e[1] + e[3] * (p + q) / 2, ...e.slice(2, 6), q - p, ...e.slice(7)]);
  });
  return rel;
}

export function buildFacadeParts(scene, { fins, bands, screens }) {
  forgetFar(o => o.userData.far === "facade");
  if (group) { scene.remove(group); group.children.forEach(c => { c.geometry.dispose(); c.dispose?.(); }); group = null; }
  if (!fins.length && !bands.length && !screens.length) return null;
  group = new THREE.Group();
  const box = new THREE.BoxGeometry(1, 1, 1), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  // Fins and bands go before the facade's own detail fades (450–1,500 m): gone by 1,300 m. Measured from the vertex
  // after instancing (the meshes sit at the world origin, so that is its world position).
  const far = smoothstep(900, GONE, positionLocal.distance(uEye).div(uLens));
  const make = (all, mat, place, colour, sink, shadow = true, thin = true) => {
    const made = [];
    for (const list of blocks(all, e => [e[0], e[1]], RELIEF_BLOCK())) {
      const m = new THREE.InstancedMesh(sink ? box.clone() : box, mat, list.length);
      list.forEach((e, i) => { place(e); M.compose(pos, q, sc); m.setMatrixAt(i, M); m.setColorAt(i, colour(e)); });
      if (sink) sinkAttr(m.geometry, list.map(sink));
      m.computeBoundingSphere();
      m.castShadow = shadow; m.receiveShadow = true;
      // Computers: gone where they have sunk whole (below), which looks the same: from the map they were 130 draws of nothing.
      if (thin) { m.userData.far = "facade"; hideBeyond(m, quality === "low" ? PHONE_RELIEF : GONE, true); }
      m.onBeforeRender = (r, s, cam) => { if (cam.isPerspectiveCamera) uEye.value.copy(cam.position); };
      group.add(m);
      made.push([m, list]);
    }
    return made;
  };
  const metal = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0.35 });
  metal.positionNode = sinkFar(far);
  make(fins, metal, ([x, z, ux, uz, nx, nz, y0, y1, w, d]) => {
    q.setFromAxisAngle(up, Math.atan2(-uz, ux));
    pos.set(x + nx * d / 2, (y0 + y1) / 2, z + nz * d / 2);
    sc.set(w, y1 - y0, d);
  }, e => col.setRGB(e[10], e[11], e[12]), e => [e[4], e[5], e[9] / 2, e[9]]);
  const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.7, metalness: 0.05 });
  solid.positionNode = sinkFar(far);
  // Bands stand 10–22 cm proud: their shadow is a line under each, which the sun's maps (8 cm and 74 cm a texel) can
  // barely draw, and 14,000 of them in every shadow pass cost more than they show.
  make(bands, solid, ([x, z, ux, uz, nx, nz, len, y0, y1, d]) => {
    q.setFromAxisAngle(up, Math.atan2(-uz, ux));
    pos.set(x + nx * d / 2, (y0 + y1) / 2, z + nz * d / 2);
    sc.set(len, y1 - y0, d);
  }, e => col.setRGB(e[10], e[11], e[12]), e => [e[4], e[5], e[9] / 2, e[9]], false);
  // Plant screens: horizontal louvre blades every 0.3 m, each lit along its top edge and shadowed under it, fading to
  // their average tone once a blade is under about three pixels tall. Screens on towers with a lit crown (the last
  // entry) are washed with light from below after dark.
  const screen = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.3 });
  const yb = positionWorld.y.div(0.3), blade = fract(yb), dB = fwidth(yb);
  const sideF = smoothstep(0.3, 0.5, abs(normalWorld.y)).oneMinus();
  const louvre = mix(float(0.78), mix(float(0.45), float(1.08), smoothstep(0.15, 0.85, blade)), smoothstep(0.25, 0.4, dB).oneMinus()).mul(sideF).add(sideF.oneMinus());
  screen.colorNode = vec3(1).mul(louvre);                        // × the instance colour (three applies it)
  const S = make(screens, screen, ([x, z, ux, uz, nx, nz, len, y0, y1]) => {
    q.setFromAxisAngle(up, Math.atan2(-uz, ux));
    pos.set(x + nx * 0.08, (y0 + y1) / 2, z + nz * 0.08);
    sc.set(len, y1 - y0, 0.16);
  }, e => col.setRGB(e[9], e[10], e[11]), undefined, true, false);   // screens shape the towers' tops: kept on phones
  // Lit screens are marked by an instanced attribute of their own.
  for (const [m, list] of S) {
    m.geometry = box.clone();
    m.geometry.setAttribute("lit", new THREE.InstancedBufferAttribute(Float32Array.from(list, e => e[12]), 1));
  }
  screen.emissiveNode = vec3(0.85, 0.9, 1).mul(attribute("lit", "float")).mul(uNight).mul(0.22).mul(sideF);
  scene.add(group);
  return group;
}

// An outline ring (local metres, flat [x, y, …]) moved inward by d (outward when d is negative, with `inside` then
// telling the side it moves to): each edge moved in along its normal, corners
// where the moved edges meet. Null when that turns the ring inside out or leaves it (a thin wing, a sharp notch).
export function insetRing(ring, d, inside) {
  const n = ring.length / 2;
  if (n < 3 || n > 80) return null;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += ring[2 * j] * ring[2 * i + 1] - ring[2 * i] * ring[2 * j + 1];
  const s = a > 0 ? 1 : -1, out = [];
  const nrm = i => { const j = (i + 1) % n, dx = ring[2 * j] - ring[2 * i], dy = ring[2 * j + 1] - ring[2 * i + 1], L = Math.hypot(dx, dy) || 1; return [-dy / L * s, dx / L * s, dx / L, dy / L]; };
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, [ax, ay, adx, ady] = nrm(p), [bx, by, bdx, bdy] = nrm(i);
    const x = ring[2 * i], y = ring[2 * i + 1];
    // Lines: (x + ax d) + t (adx, ady) and (x + bx d) + u (bdx, bdy).
    const den = adx * bdy - ady * bdx;
    if (Math.abs(den) < 0.05) { out.push(x + (ax + bx) / 2 * d, y + (ay + by) / 2 * d); continue; }
    const rx = (bx - ax) * d, ry = (by - ay) * d, t = (rx * bdy - ry * bdx) / den;
    out.push(x + ax * d + adx * t, y + ay * d + ady * t);
  }
  for (let i = 0; i < n; i++) {
    const mx = (out[2 * i] + out[2 * ((i + 1) % n)]) / 2, my = (out[2 * i + 1] + out[2 * ((i + 1) % n) + 1]) / 2;
    if (!inside(out[2 * i], out[2 * i + 1], ring) || !inside(mx, my, ring)) return null;
    if (Math.hypot(out[2 * i] - ring[2 * i], out[2 * i + 1] - ring[2 * i + 1]) > Math.abs(d) * 4) return null;   // a spike at a sharp corner
  }
  // Edges must keep their direction (an edge shorter than the inset flips) and not cross each other.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ox = ring[2 * j] - ring[2 * i], oy = ring[2 * j + 1] - ring[2 * i + 1], nx = out[2 * j] - out[2 * i], ny = out[2 * j + 1] - out[2 * i + 1];
    if (ox * nx + oy * ny <= 0) return null;
  }
  for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) {
    if (i === 0 && k === n - 1) continue;
    if (cross(out, i, (i + 1) % n, k, (k + 1) % n)) return null;
  }
  return out;
}
function cross(P, a, b, c, d) {
  const o = (p, q, r) => Math.sign((P[2 * q] - P[2 * p]) * (P[2 * r + 1] - P[2 * p + 1]) - (P[2 * q + 1] - P[2 * p + 1]) * (P[2 * r] - P[2 * p]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
