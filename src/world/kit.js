// The footpath kit (kit.json, tools/cbd/kit.mjs): street cabinets, bicycle racks, drinking fountains, post boxes,
// payphones, picnic tables, barbecues, CCTV cameras, recycling bins, maps and noticeboards, fingerposts, artworks,
// memorials and flagpoles where OSM and Council have them. Each kind is built once in code (vertex colours, one
// material), set down at its place and merged per 250 m block, so a block is one draw call. Near the camera only.
// Where each stands comes from the data; how each looks (sizes, colours, the artworks' forms) is a rule: OSM says
// what is there, not what it looks like. Scenery.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { standAt } from "./kerb.js";
import { city } from "./city.js";
import { quality } from "../render/engine.js";
import { hideBeyond, forgetFar } from "./farview.js";
import { blocks } from "./facadeparts.js";
import { deckOver } from "./bridges.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { whole } from "./pace.js";

let group = null;
const NEAR = 170, NEAR_LOW = 70;
const c = new THREE.Color();
// Pieces in the kind's own frame: x its front (toward the road), z across it, y up from the ground.
function paint(g, col) {
  g.deleteAttribute("uv");
  if (g.index) g = g.toNonIndexed();
  c.set(col);
  const a = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}
const box = (w, h, d, col, x = 0, y = 0, z = 0) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), col);
const cyl = (r, h, col, x = 0, y = 0, z = 0, seg = 8, r2 = r) => paint(new THREE.CylinderGeometry(r2, r, h, seg).translate(x, y + h / 2, z), col);
// A tube from a to b.
const V = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), Q = new THREE.Quaternion();
function tube(a, b, r, col, seg = 6) {
  const d = V.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length();
  const g = new THREE.CylinderGeometry(r, r, L, seg).translate(0, L / 2, 0);
  g.applyQuaternion(Q.setFromUnitVectors(UP, d.normalize())).translate(...a);
  return paint(g, col);
}
const STEEL = 0x9ea4a6, DARK = 0x2e3236, BRONZE = 0x5c4a30, GRANITE = 0x8d8a84;

// One kind's pieces, for a parameter p and a seed s (0–1).
function parts(kind, p, s) {
  switch (kind) {
    case 1: return [box(0.42, 0.1, 0.92, 0x6f7672), box(0.4, 1.2, 0.9, 0x7f8984, 0, 0.1), box(0.46, 0.04, 0.96, 0x6c7470, 0, 1.3), box(0.005, 1.05, 0.01, 0x55605a, 0.201, 0.18)];
    case 2: {   // hoops 0.9 m apart across, each an inverted U 0.75 m high, 0.7 m deep
      const out = [];
      for (let k = 0; k < p; k++) {
        const z = (k - (p - 1) / 2) * 0.9;
        out.push(tube([-0.35, 0, z], [-0.35, 0.68, z], 0.025, STEEL), tube([0.35, 0, z], [0.35, 0.68, z], 0.025, STEEL), tube([-0.36, 0.7, z], [0.36, 0.7, z], 0.025, STEEL));
      }
      return out;
    }
    case 3: return [cyl(0.13, 0.82, 0x8f969a, 0, 0, 0, 10), cyl(0.2, 0.08, 0xb9bdbf, 0.04, 0.82, 0, 12, 0.24), box(0.12, 0.08, 0.06, 0x6d7478, 0.14, 0.86)];
    case 4: return [box(0.46, 1.1, 0.46, p ? 0xe8b411 : 0xc0141f), box(0.5, 0.06, 0.5, p ? 0xc7980c : 0xa3111a, 0, 1.1),   // red, or yellow for express mail (p 1)
      box(0.01, 0.05, 0.26, 0x2a0a0c, 0.231, 0.9), box(0.01, 0.14, 0.3, 0xe8e2d0, 0.231, 0.6)];
    case 5: return [cyl(0.05, 1.9, DARK), box(0.22, 0.5, 0.42, 0x23395c, 0.1, 1.0), box(0.36, 0.04, 0.5, 0x23395c, 0.12, 1.55), box(0.01, 0.18, 0.12, 0x9aa7b5, 0.212, 1.25)];
    case 6: {   // a table 1.8 m along z, benches either side
      const T = 0x8b6b49, F = 0x3c3f40, out = [box(0.8, 0.05, 1.8, T, 0, 0.72), box(0.3, 0.04, 1.8, T, 0.6, 0.43), box(0.3, 0.04, 1.8, T, -0.6, 0.43)];
      for (const z of [-0.7, 0.7]) out.push(box(0.06, 0.72, 0.06, F, 0, 0, z), box(1.5, 0.05, 0.06, F, 0, 0.38, z));
      return out;
    }
    case 7: return [box(0.8, 0.85, 1.6, 0x8f5a44), box(0.84, 0.06, 1.64, 0xc6cacc, 0, 0.85), box(0.5, 0.01, 0.7, 0x2b2b2b, 0, 0.91, -0.35), box(0.01, 0.2, 0.3, 0x2b2b2b, 0.401, 0.55, 0.45)];
    case 8: {
      const dome = paint(new THREE.SphereGeometry(0.09, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0x1c1f22);
      if (p === 1) return [box(0.34, 0.05, 0.05, 0xd8d8d4, -0.17, 3.9), box(0.2, 0.08, 0.2, 0xd8d8d4, 0, 3.82), dome.translate(0, 3.82, 0)];
      return [cyl(0.06, 4.4, 0x8e9497, 0, 0, 0, 8, 0.05), box(0.45, 0.05, 0.05, 0x8e9497, 0.22, 4.2), box(0.2, 0.08, 0.2, 0xd8d8d4, 0.45, 4.12), dome.translate(0.45, 4.12, 0)];
    }
    case 9: return [box(0.58, 0.98, 0.58, 0x355640, 0, 0.04), box(0.62, 0.05, 0.6, 0xe0b52c, 0.02, 1.02), cyl(0.1, 0.06, 0x1c1c1c, -0.27, 0, 0.22, 8), cyl(0.1, 0.06, 0x1c1c1c, -0.27, 0, -0.22, 8)];
    case 10: {   // a map of the city on both sides: streets, the river's bend, a park and where you are; only its look, not a real map
      const out = [box(0.14, 2.15, 0.8, 0x2b2f33), box(0.01, 1.3, 0.66, 0xd9d3c2, 0.071, 0.5), box(0.01, 1.3, 0.66, 0xd9d3c2, -0.071, 0.5), box(0.15, 0.22, 0.81, 0x1d5f7a, 0, 1.85)];
      for (const s of [1, -1]) {
        const flat = (z, y, w, h, c, turn = 0, up = 0) => out.push(paint(new THREE.PlaneGeometry(w, h).rotateZ(turn).rotateY(s * Math.PI / 2).translate(s * (0.0795 + up), y, -s * z), c));
        for (const y of [0.86, 1.01, 1.16, 1.31, 1.46, 1.61]) flat(0, y, 0.6, 0.014, 0xf6f3ea);
        for (const z of [-0.24, -0.12, 0, 0.12, 0.24]) flat(z, 1.24, 0.014, 0.98, 0xf6f3ea);
        flat(0.18, 1.085, 0.22, 0.12, 0x8fae78, 0, 0.001);
        flat(-0.17, 1.42, 0.09, 0.44, 0x6fa3bd, 0.25, 0.002); flat(-0.06, 1.12, 0.09, 0.3, 0x6fa3bd, 0.62, 0.0022); flat(0.13, 0.95, 0.34, 0.09, 0x6fa3bd, -0.12, 0.0024);
        flat(0.07, 1.38, 0.035, 0.035, 0xc22f2f, Math.PI / 4, 0.003);
        for (const [y, w] of [[0.67, 0.5], [0.62, 0.42], [0.57, 0.46]]) flat((w - 0.56) / 2, y, w, 0.018, 0x5d5a52);
      }
      return out;
    }
    case 11: {
      const out = [cyl(0.045, 2.7, DARK)];
      for (let k = 0; k < 3; k++) {
        const a = (s * 7 + k * 2.1) % (Math.PI * 2), g = box(0.62, 0.13, 0.025, 0x2a5d43, 0.31, 2.35 - k * 0.2);
        out.push(g.rotateY(a));
      }
      return out;
    }
    case 12: {
      const k = p || 1, out = [box(0.9 * k ** 0.5, 0.9, 0.9 * k ** 0.5, GRANITE)];
      if (p === 2) {   // a standing figure in a long coat, a little over life size (who it is and the pose aren't known; it faces +x, turned a little by s)
        const V = (r, y) => new THREE.Vector2(r, y), turn = (s - 0.5) * 0.9, bronze = g => paint(g.rotateY(turn), BRONZE);
        const coat = new THREE.LatheGeometry([V(0.34, 0.95), V(0.3, 1.25), V(0.24, 1.7), V(0.21, 2.0), V(0.25, 2.3), V(0.275, 2.45), V(0.22, 2.56), V(0.09, 2.62), V(0.08, 2.72)], 14).scale(0.66, 1, 1);
        out.push(paint(new THREE.CylinderGeometry(0.4, 0.42, 0.07, 14).translate(0, 0.93, 0), BRONZE), bronze(coat), bronze(new THREE.SphereGeometry(0.125, 12, 10).scale(1.05, 1.28, 0.9).translate(0.02, 2.84, 0)));
        // One arm at its side, the other bent with a hand on the lapel.
        const arm = (a, b, r) => { const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), L = d.length(); return bronze(new THREE.CapsuleGeometry(r, L, 3, 8).translate(0, L / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...a)); };
        out.push(arm([0, 2.42, 0.27], [0.03, 2.05, 0.33], 0.065), arm([0.03, 2.05, 0.33], [0.12, 1.75, 0.3], 0.055), arm([0, 2.42, -0.27], [0.02, 2.1, -0.34], 0.065), arm([0.02, 2.1, -0.34], [0.21, 2.24, -0.1], 0.055));
      }
      else if (p === 3) out.push(paint(new THREE.IcosahedronGeometry(0.55, 0).scale(0.7, 1.9, 0.7).rotateY(s * 3).translate(0, 1.9, 0), BRONZE));
      else out.push(paint(new THREE.TorusGeometry(0.45, 0.09, 8, 20).rotateY(s * 3).translate(0, 1.45, 0), 0x6f6e6a));
      return out;
    }
    case 13: return [box(0.7, 0.2, 1.4, 0x9d9078), box(0.5, 1.4, 1.15, 0xb7a789, 0, 0.2), box(0.01, 0.45, 0.7, 0x3b3226, 0.251, 0.75)];
    case 14: return [cyl(0.07, 9, 0xeeeeea, 0, 0, 0, 8, 0.04), paint(new THREE.SphereGeometry(0.08, 8, 6).translate(0, 9.05, 0), 0xc8a64a), box(0.02, 0.9, 1.8, 0x1d2a6b, 0, 7.9, 0.95)];
  }
  return [];
}

export const buildKit = (...a) => whole(kitPieces(...a));
export function* kitPieces(scene) {
  forgetFar(o => o.userData.far === "kit");
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); group = null; }
  const K = city.data?.kit;
  if (S.scene !== "cbd" || !K) return;
  const low = quality === "low";
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const list = [];
  for (let i = 0; i < K.items.length; i += 5) { yield;
    const kind = K.items[i], x = K.items[i + 1] - ox, z = K.items[i + 2] - oz, a = K.items[i + 3], p = K.items[i + 4];
    // Tall things not under a deck lower than their top.
    const top = { 8: 4.5, 14: 9.2, 11: 2.7, 10: 2.2, 12: 2.4, 5: 1.9 }[kind] || 1.4, under = deckOver(x, z);
    if (under != null && under < standAt(x, z) + top) continue;
    list.push({ kind, x, z, a, p, s: Math.abs(Math.sin(x * 12.9898 + z * 78.233)) % 1 });
  }
  group = new THREE.Group(); group.name = "kit";
  const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 });
  const M = new THREE.Matrix4();
  for (const b of blocks(list, e => [e.x, e.z], 250)) { yield;
    const geos = [];
    for (const e of b) {
      const y = standAt(e.x, e.z);
      M.makeRotationY(-e.a).setPosition(e.x, y, e.z);
      for (const g of parts(e.kind, e.p, e.s)) { g.applyMatrix4(M); geos.push(g); }
    }
    if (!geos.length) continue;
    const m = new THREE.Mesh(mergeGeometries(geos), mat);
    geos.forEach(g => g.dispose());
    m.castShadow = !low; m.receiveShadow = true; m.userData.far = "kit";
    group.add(m); hideBeyond(m, low ? NEAR_LOW : NEAR);
  }
  scene.add(group);
}

// Footprints walkers keep clear of (people.js), as rings in local metres: everything but cameras, fingerposts and
// flagpoles (too thin to matter).
export function kitSolids() {
  const K = city.data?.kit; if (!K) return [];
  const SIZE = { 1: [0.5, 1], 2: [0.9, 1], 3: [0.5, 0.5], 4: [0.6, 0.6], 5: [0.5, 0.6], 6: [1.9, 2], 7: [1, 1.8], 9: [0.7, 0.7], 10: [0.3, 0.9], 12: [1.1, 1.1], 13: [0.8, 1.5] };
  const out = [];
  for (let i = 0; i < K.items.length; i += 5) {
    const kind = K.items[i], s = SIZE[kind]; if (!s) continue;
    const x = K.items[i + 1], y = K.items[i + 2], a = K.items[i + 3], d = s[0] / 2, w = (kind === 2 ? 0.9 * K.items[i + 4] : s[1]) / 2;
    const fx = Math.cos(a), fy = Math.sin(a), tx = -fy, ty = fx;
    out.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([u, v]) => [x + fx * u * d + tx * v * w, y + fy * u * d + ty * v * w]));
  }
  return out;
}
export const kitState = () => group ? { blocks: group.children.length, shown: group.children.filter(m => m.visible).length, tris: group.children.reduce((s, m) => s + m.geometry.attributes.position.count / 3, 0) } : null;
