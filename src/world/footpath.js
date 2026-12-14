// What stands on the CBD's footpaths (footpath.json, built by tools/cbd/footpath.mjs): awnings where the 2019
// LiDAR saw them, bus shelters and stop poles, benches and bins from OpenStreetMap. Scenery: the model never sees
// it, and water rises past it. Kerb ramps' tactile pads are ground paint, drawn by streets.js.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { standAt as groundAt } from "./kerb.js";
import { city } from "./city.js";
import { awningLit } from "./nightlight.js";
import { uNight } from "../render/sky.js";
import { vec3 } from "three/tsl";

let group = null;

export function buildFootpath(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  const F = city.data?.footpath;
  if (S.scene !== "cbd" || !F) return;
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, ...o });

  // ---------- bus stops, benches, bins: instanced boxes ----------
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const parts = { roof: [], glass: [], post: [], seat: [], sign: [], bin: [], soffit: [], fascia: [], lamp: [] };
  // ---------- awnings: level slabs off the wall, stepping with the street every 10 m or so ----------
  F.awnings.forEach(([h, x0, y0, x1, y1, nx, ny, depth], a) => {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 10)), hd = Math.atan2(nx, ny), lit = awningLit(a);
    for (let k = 0; k < n; k++) {
      const s0 = k / n, s1 = (k + 1) / n, wx = x0 + (x1 - x0) * (s0 + s1) / 2 - ox, wz = y0 + (y1 - y0) * (s0 + s1) / 2 - oz;
      const len = L / n + 0.02, y = groundAt(wx + nx * depth / 2, wz + ny * depth / 2) + h;   // ground under its middle
      parts.soffit.push([new THREE.Vector3(wx + nx * depth / 2, y - 0.2, wz + ny * depth / 2), hd, new THREE.Vector3(len, 0.2, depth)]);
      parts.fascia.push([new THREE.Vector3(wx + nx * (depth - 0.05), y - 0.45, wz + ny * (depth - 0.05)), hd, new THREE.Vector3(len, 0.5, 0.1)]);
      // Downlights in the soffit every 2.4 m (the night light map, nightlight.js, throws their light on the pavement).
      const m = Math.max(1, Math.round(len / 2.4)), ux = (x1 - x0) / L, uz = (y1 - y0) / L;
      for (let i = 0; lit && i < m; i++) {
        const t = ((i + 0.5) / m - 0.5) * len;
        parts.lamp.push([new THREE.Vector3(wx + nx * depth / 2 + ux * t, y - 0.215, wz + ny * depth / 2 + uz * t), hd, new THREE.Vector3(0.22, 0.02, 0.22)]);
      }
    }
  });
  // Place a box in a frame at (x, z) turned by h (local +z toward (sin h, cos h)), offset (a along local x, c
  // along local z), standing from height y0, of size sx × sy × sz.
  const at = (list, x, z, h, a, c, y0, sx, sy, sz) => {
    const cs = Math.cos(h), sn = Math.sin(h), px = x + a * cs + c * sn, pz = z - a * sn + c * cs;
    list.push([new THREE.Vector3(px, groundAt(px, pz) + y0, pz), h, new THREE.Vector3(sx, sy, sz)]);
  };
  for (const [lx, ly, ux, uy, shelter] of F.stops) {
    const x = lx - ox, z = ly - oz, h = Math.atan2(ux, uy);        // local +z toward the road
    if (shelter) {
      at(parts.roof, x, z, h, 0, 0, 2.5, 3.8, 0.12, 1.8);
      at(parts.glass, x, z, h, 0, -0.8, 0.15, 3.6, 2.3, 0.05);
      at(parts.glass, x, z, h, -1.85, -0.2, 0.15, 0.05, 2.3, 1.2);
      for (const a of [-1.85, 1.85]) at(parts.post, x, z, h, a, -0.8, 0, 0.1, 2.5, 0.1);
      at(parts.seat, x, z, h, 0.4, -0.55, 0.42, 2.0, 0.06, 0.4);                         // the bench, on two legs
      for (const a of [-0.45, 1.25]) at(parts.post, x, z, h, a, -0.55, 0, 0.06, 0.42, 0.34);
    } else {
      at(parts.post, x, z, h, 0, 0.3, 0, 0.07, 2.6, 0.07);
      at(parts.sign, x, z, h, 0, 0.3, 2.15, 0.45, 0.4, 0.04);
    }
  }
  for (const [lx, ly, ux, uy, kind] of F.furniture) {
    const x = lx - ox, z = ly - oz, h = Math.atan2(-uy, ux);    // local x along the kerb, local +z away from the road
    if (kind === 1) { at(parts.seat, x, z, h, 0, 0, 0.42, 1.8, 0.06, 0.45); at(parts.seat, x, z, h, 0, 0.22, 0.45, 1.8, 0.45, 0.05); for (const a of [-0.75, 0.75]) at(parts.post, x, z, h, a, 0, 0, 0.06, 0.42, 0.4); }
    else at(parts.bin, x, z, h, 0, 0, 0, 0.55, 0.95, 0.55);
  }
  const make = (list, mat, shadow = true) => {
    if (!list.length) return;
    const m = new THREE.InstancedMesh(box, mat, list.length), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    list.forEach(([p, h, s], k) => m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)));
    m.castShadow = shadow; m.receiveShadow = true;
    group.add(m);
  };
  make(parts.roof, std({ color: 0xdfe2e4, roughness: 0.5, metalness: 0.3 }));
  make(parts.soffit, std({ color: 0xc4c8c9, roughness: 0.7 }));
  make(parts.fascia, std({ color: 0x59626a, roughness: 0.45, metalness: 0.3 }));
  const down = std({ color: 0xe8e6e0, roughness: 0.4 });
  down.emissiveNode = vec3(1, 0.86, 0.66).mul(uNight.mul(4));
  make(parts.lamp, down, false);
  // Shelter glass: see-through, a faint grey-green tint; it neither casts shadows nor hides what's behind it.
  make(parts.glass, std({ color: 0xa9c2c4, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false }), false);
  make(parts.post, std({ color: 0x3a3f44, roughness: 0.5, metalness: 0.4 }));
  make(parts.seat, std({ color: 0x8a6a48, roughness: 0.85 }));
  make(parts.sign, std({ color: 0xf1c400, roughness: 0.6 }));
  make(parts.bin, std({ color: 0x2f3437, roughness: 0.7 }));
  scene.add(group);
}
