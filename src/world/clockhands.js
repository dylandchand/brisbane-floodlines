// The hands of the clocks drawn in the city (City Hall's four faces, the General Post Office's), at the flood's own
// time. A building that draws a clock leaves its hands out and says where they go (addClock); landmarks.js makes them
// one small mesh in the facade material (`buildHands`, no shader of its own), and updateHands turns them when the
// minute changes, on the CPU: ten boxes. Until a flood's clock is known they stand at ten past ten.
import * as THREE from "three/webgpu";
import { hideBeyond, forgetFar } from "./farview.js";
import { WALLS_AT } from "../render/engine.js";

const BNE = 10 * 3600e3, SEEN = 900;         // Brisbane's time; m: from there a hand is a fraction of a pixel
let clocks = [], mesh = null, rest = null, spans = [], shown = null;

// c: the middle of the face [x, y, z] in the world; n: its outward direction [x, z]; hour, minute: { long, wide, out }
// (m; `out` from c to the hand's middle, along n); ground: the building's ground, for the facade shader; col: a colour.
export const addClock = c => { clocks.push(c); };
export const forgetClocks = () => { clocks = []; };

// piece(geometry, colour, ground) → the geometry with the facade material's attributes; use(mesh) gives it the material.
export function buildHands(scene, piece, merge, use) {
  if (mesh) { forgetFar(o => o === mesh); scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  spans = []; shown = null;
  if (!clocks.length) return;
  const parts = []; let at = 0;
  for (const c of clocks) for (const [h, per] of [[c.hour, 12], [c.minute, 1]]) {
    // Upright, in the face's own axes: across, up, out; a short tail past the middle.
    const g = new THREE.BoxGeometry(h.wide, h.long * 1.18, h.deep ?? 0.05).translate(0, h.long * 0.41, h.out), p = piece(g, c.col, c.ground);
    spans.push({ c, per, start: at, count: p.attributes.position.count }); at += p.attributes.position.count; parts.push(p);
  }
  const g = merge(parts); for (const p of parts) p.dispose();
  rest = { position: g.attributes.position.array.slice(), normal: g.attributes.normal.array.slice() };
  mesh = new THREE.Mesh(g); use(mesh); mesh.name = "clock hands"; mesh.receiveShadow = true; mesh.renderOrder = WALLS_AT;
  turn(10 * 60 + 10);
  g.computeBoundingBox(); g.computeBoundingSphere(); g.boundingBox.expandByScalar(3); g.boundingSphere.radius += 3;
  scene.add(mesh); hideBeyond(mesh, SEEN);
}

function turn(min) {
  shown = min;
  const P = mesh.geometry.attributes.position, N = mesh.geometry.attributes.normal;
  for (const { c, per, start, count } of spans) {
    const a = (min / 60 / per) * Math.PI * 2, s = Math.sin(a), k = Math.cos(a), [nx, nz] = c.n;
    for (const [out, src, o] of [[P.array, rest.position, c.c], [N.array, rest.normal, [0, 0, 0]]]) for (let i = start * 3; i < (start + count) * 3; i += 3) {
      const u = src[i] * k + src[i + 1] * s, v = src[i + 1] * k - src[i] * s, d = src[i + 2];     // clockwise as one looks at the face
      out[i] = o[0] + nz * u + nx * d; out[i + 1] = o[1] + v; out[i + 2] = o[2] - nx * u + nz * d;
    }
  }
  P.needsUpdate = N.needsUpdate = true;
}

// Each frame: ms since 1970, or null with no flood's clock.
export function updateHands(ms) {
  if (!mesh || !mesh.visible || ms == null) return;
  const min = Math.floor((ms + BNE) / 60e3) % 720;
  if (min !== shown) turn(min);
}
export const handsState = () => ({ clocks: clocks.length, at: clocks.map(c => [...c.c, ...c.n]), shown: shown == null ? null : `${Math.floor(shown / 60) || 12}:${String(shown % 60).padStart(2, "0")}`, vertices: rest ? rest.position.length / 3 : 0 });   // console checks
