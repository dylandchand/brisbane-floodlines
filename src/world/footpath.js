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
// Light pole heads in the malls and squares, [x, head height, z, ground, strength] like props.js's lamps (strength 0.5), for the night light map.
export let plazaLamps = [];
let bedsDrawn = null;   // the garden beds drawn (some are left out); plazaSolids keeps walkers off these
// A whole-number hash in 0–1 (Hoskins' hash11), so an awning's posts don't depend on the order things are built in.
const hashOf = x => { let q = (x * 0.1031) % 1; q *= q + 33.33; q *= q + q; return q % 1; };
// Point in a flat ring [x0, y0, x1, y1, ...] (even-odd).
const inRing = (r, x, y) => {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  return c;
};

export function buildFootpath(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  const F = city.data?.footpath;
  plazaLamps = [];
  if (S.scene !== "cbd" || !F) return;
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, ...o });

  // ---------- bus stops, benches, bins: instanced boxes ----------
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const parts = { roof: [], glass: [], post: [], seat: [], sign: [], bin: [], soffit: [], fascia: [], lamp: [], prop: [], rod: [],
    kiosk: [], kglass: [], kroof: [], kband: [], mpole: [], mhead: [], planter: [], rplanter: [], soil: [], shrub: [], ttop: [], chair: [], upole: [], canopy: [],
    plinth: [], bronze: [], steel: [], phone: [], stage: [] };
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
      // What holds it up. Deep awnings (3.2 m and more, and half of those from 2.4 m) stand on posts along the
      // outer edge, about every 4 m, 0.3 m in from the fascia (a verandah on the kerb); the rest hang from the wall on
      // tie rods every 3 m or so, from 1.6 m up the wall to the fascia. By rule, not seen: the LiDAR can't see posts
      // under an awning, and OSM maps none. Each piece of a strip has its own.
      const propped = depth >= 3.2 || (depth >= 2.4 && hashOf(a) < 0.5);
      const np = Math.max(1, Math.round(len / (propped ? 4 : 3)));
      for (let i = 0; i < np; i++) {
        const t = (np === 1 ? 0 : ((i + 0.5) / np - 0.5)) * len;
        if (propped) {
          const px = wx + nx * (depth - 0.3) + ux * t, pz = wz + ny * (depth - 0.3) + uz * t, g = groundAt(px, pz);
          if (y - 0.3 - g > 1.8) parts.prop.push([new THREE.Vector3(px, g, pz), hd, new THREE.Vector3(0.11, y - 0.3 - g, 0.11)]);
        } else if (depth >= 1.5) {
          const a0 = new THREE.Vector3(wx + ux * t, y + 1.6, wz + uz * t), a1 = new THREE.Vector3(wx + nx * (depth - 0.12) + ux * t, y - 0.2, wz + ny * (depth - 0.12) + uz * t);
          parts.rod.push([a0, a1]);
        }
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
  plazaFurniture(F.plaza || [], parts, at, ox, oz);
  const make = (list, mat, shadow = true, geo = box) => {
    if (!list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, list.length), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    list.forEach(([p, h, s, c], k) => { m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)); if (c) m.setColorAt(k, c); });
    m.castShadow = shadow; m.receiveShadow = true;
    group.add(m);
    return m;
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
  make(parts.prop, std({ color: 0x3b4441, roughness: 0.55, metalness: 0.3 }));
  // Tie rods: a thin box from the wall to the fascia, turned along the rod. Too thin to matter to the sun's shadows.
  if (parts.rod.length) {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std({ color: 0x4a5056, roughness: 0.5, metalness: 0.5 }), parts.rod.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), c = new THREE.Vector3(), sc = new THREE.Vector3();
    parts.rod.forEach(([a0, a1], k) => { d.subVectors(a1, a0); const L = d.length(); q.setFromUnitVectors(Y, d.normalize()); m.setMatrixAt(k, M.compose(c.addVectors(a0, a1).multiplyScalar(0.5), q, sc.set(0.04, L, 0.04))); });
    m.receiveShadow = true;
    group.add(m);
  }
  make(parts.seat, std({ color: 0x8a6a48, roughness: 0.85 }));
  make(parts.sign, std({ color: 0xf1c400, roughness: 0.6 }));
  make(parts.bin, std({ color: 0x2f3437, roughness: 0.7 }));
  // Malls and squares (footpath.json plaza and beds).
  const cyl = (n = 12) => new THREE.CylinderGeometry(1, 1, 1, n).translate(0, 0.5, 0);
  const white = std({ color: 0xffffff });
  make(parts.kiosk, white);
  make(parts.kglass, std({ color: 0x27333a, roughness: 0.15, metalness: 0.5 }));
  make(parts.kband, white, false);
  make(parts.kroof, std({ color: 0xe9ebea, roughness: 0.6, metalness: 0.2 }));
  make(parts.mpole, std({ color: 0x3b4540, roughness: 0.45, metalness: 0.6 }), true, cyl(10));
  const head = std({ color: 0xf2efe6, roughness: 0.3 });
  head.emissiveNode = vec3(1, 0.86, 0.64).mul(uNight.mul(3.2).add(0.15));
  make(parts.mhead, head, false, cyl(10));
  make(parts.planter, std({ color: 0xb7b2a6, roughness: 0.9 }));
  make(parts.rplanter, std({ color: 0xb7b2a6, roughness: 0.9 }), true, cyl(16));
  make(parts.soil, std({ color: 0x3d3226, roughness: 1 }), false);
  make(parts.shrub, std({ color: 0xffffff, roughness: 0.85 }), true, new THREE.IcosahedronGeometry(1, 1).translate(0, 1, 0));
  make(parts.ttop, std({ color: 0xd9d6cf, roughness: 0.5, metalness: 0.3 }), false, cyl(14));
  make(parts.chair, std({ color: 0x8e9498, roughness: 0.4, metalness: 0.6 }), false);
  make(parts.upole, std({ color: 0xcfcac0, roughness: 0.5, metalness: 0.4 }), false, cyl(6));
  make(parts.canopy, std({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), true, new THREE.ConeGeometry(1, 1, 8, 1, true).translate(0, 0.5, 0));
  make(parts.plinth, std({ color: 0xa9a294, roughness: 0.9 }));
  make(parts.bronze, std({ color: 0x5b4630, roughness: 0.35, metalness: 0.8 }), true, new THREE.IcosahedronGeometry(1, 1).translate(0, 1, 0));
  make(parts.steel, std({ color: 0x9aa0a4, roughness: 0.35, metalness: 0.8 }));
  make(parts.phone, std({ color: 0xffffff, roughness: 0.5, metalness: 0.2 }));
  make(parts.stage, std({ color: 0xffffff, roughness: 0.7 }));
  // Garden beds (OSM, inside squares): planting in a concrete kerb, its top level 0.4 m over the highest ground
  // inside it (sampled every 1.5 m: the squares slope, and a bed set at the ground under its middle sank into the
  // uphill side), its walls down past the lowest. A bed whose ground spans over 1.5 m crosses something else
  // (a building, steps) and is left out.
  bedsDrawn = [];
  for (const ring of F.beds || []) {
    const n = ring.length / 2; let cx = 0, cz = 0, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let k = 0; k < n; k++) {
      const x = ring[2 * k], y = ring[2 * k + 1];
      cx += x / n; cz += y / n; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    let lo = Infinity, hi = -Infinity;
    const take = (x, y) => { const g = groundAt(x - ox, y - oz); lo = Math.min(lo, g); hi = Math.max(hi, g); };
    for (let k = 0; k < n; k++) take(ring[2 * k], ring[2 * k + 1]);
    for (let y = y0 + 0.75; y < y1; y += 1.5) for (let x = x0 + 0.75; x < x1; x += 1.5) if (inRing(ring, x, y)) take(x, y);
    if (hi - lo > 1.5) continue;
    bedsDrawn.push(ring);
    const depth = hi - lo + 0.4 + 0.3;
    const shape = new THREE.Shape();
    for (let k = 0; k < n; k++) shape[k ? "lineTo" : "moveTo"](ring[2 * k] - cx, -(ring[2 * k + 1] - cz));
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, [std({ color: 0x55703a, roughness: 0.95, side: THREE.DoubleSide }), std({ color: 0xb7b2a6, roughness: 0.9, side: THREE.DoubleSide })]);
    m.position.set(cx - ox, lo - 0.3, cz - oz);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  }
  scene.add(group);
}

// Furniture for the malls and squares (tools/cbd/plazas.mjs): [kind, x, y, facing fx, fy, a, b] in local metres.
// Boxes and a few shapes, each kind's parts in the lists `parts` holds; `at` places them on the ground.
const KIOSK = [0x24433a, 0x2b2f33, 0x7a2b2b, 0x1f3550, 0xe6e1d4].map(c => new THREE.Color(c));
const UMBRELLA = [0xefe9da, 0x23493a, 0x22314f, 0xa5482f, 0x1f2224].map(c => new THREE.Color(c));
const SHRUB = [0x4e6b35, 0x5d7a3c, 0x3f5c32, 0x6b7f3a].map(c => new THREE.Color(c));
function plazaFurniture(list, parts, at, ox, oz) {
  const col = (lst, c) => { lst[lst.length - 1][3] = c; };
  for (const [kind, lx, ly, fx, fy, a, b] of list) {
    const x = lx - ox, z = ly - oz, h = Math.atan2(fx, fy), hs = hashOf(lx * 13.7 + ly * 7.1);
    if (kind === 1) {                       // a kiosk: a panelled base, a glazed upper half, a sign band, a flat roof
      const L = Math.max(2.4, a), D = Math.max(1.8, b), c = KIOSK[Math.floor(hs * KIOSK.length)];
      at(parts.kiosk, x, z, h, 0, 0, 0, L, 1.05, D); col(parts.kiosk, c);
      at(parts.kglass, x, z, h, 0, 0, 1.05, L - 0.12, 1.35, D - 0.12);
      for (const [cx, cz, sx, sz] of [[-L / 2 + 0.06, 0, 0.12, D], [L / 2 - 0.06, 0, 0.12, D], [0, -D / 2 + 0.06, L, 0.12], [0, D / 2 - 0.06, L, 0.12]])
        at(parts.kiosk, x, z, h, cx, cz, 1.05, sx, 1.35, sz), col(parts.kiosk, c);
      at(parts.kband, x, z, h, 0, 0, 2.4, L + 0.08, 0.42, D + 0.08); col(parts.kband, c);
      at(parts.kroof, x, z, h, 0, 0, 2.82, L + 0.9, 0.14, D + 0.9);
    } else if (kind === 2) {                // a tall light pole with a cylindrical lantern
      const H = a || 7;
      at(parts.mpole, x, z, 0, 0, 0, 0, 0.075, H, 0.075);
      at(parts.mhead, x, z, 0, 0, 0, H, 0.22, 0.55, 0.22);
      const p = parts.mhead[parts.mhead.length - 1][0];
      plazaLamps.push([p.x, p.y + 0.2, p.z, p.y - H, 0.5]);   // half a street lamp's pool: they stand among street lamps
    } else if (kind === 3) {                // a planter with a shrub
      const S = a || 1.4, c = SHRUB[Math.floor(hs * SHRUB.length)];
      if (b) at(parts.rplanter, x, z, h, 0, 0, 0, S / 2, 0.55, S / 2); else at(parts.planter, x, z, h, 0, 0, 0, S, 0.55, S);
      at(parts.soil, x, z, h, 0, 0, 0.5, S * 0.86, 0.06, S * 0.86);
      at(parts.shrub, x, z, h, 0, 0, 0.35, S * 0.38, 0.42 + hs * 0.25, S * 0.38); col(parts.shrub, c);
    } else if (kind === 4) {                // a café table under an umbrella, with chairs round it
      at(parts.ttop, x, z, h, 0, 0, 0.72, 0.38, 0.04, 0.38);
      at(parts.ttop, x, z, h, 0, 0, 0, 0.22, 0.03, 0.22);                          // its foot
      at(parts.upole, x, z, h, 0, 0, 0, 0.03, 2.45, 0.03);
      at(parts.canopy, x, z, h, 0, 0, 2.05, 1.25, 0.45, 1.25); col(parts.canopy, UMBRELLA[Math.round(a) % UMBRELLA.length]);
      const n = b || 3;
      for (let k = 0; k < n; k++) {
        const t = h + Math.PI * 0.25 + k * Math.PI * 2 / n, cx = Math.sin(t) * 0.62, cz = Math.cos(t) * 0.62;
        at(parts.chair, x + cx, z + cz, t, 0, 0, 0.44, 0.42, 0.035, 0.42);           // seat
        at(parts.chair, x + cx, z + cz, t, 0, 0.2, 0.62, 0.42, 0.3, 0.025);          // back
        for (const [u, v] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.19], [0.18, 0.19]])
          at(parts.chair, x + cx, z + cz, t, u, v, 0, 0.03, v > 0 ? 0.92 : 0.44, 0.03);   // legs, the back ones up to the backrest
      }
    } else if (kind === 5) {                // an artwork on a plinth (its form a stand-in: OSM gives no shape)
      const S = a || 1.2;
      at(parts.plinth, x, z, h, 0, 0, 0, S, 0.8, S);
      const k = Math.round(b);
      if (k === 0) at(parts.bronze, x, z, h, 0, 0, 0.8, S * 0.3, 0.9, S * 0.3);
      else if (k === 1) { at(parts.bronze, x, z, h, -S * 0.15, 0, 0.8, S * 0.22, 0.7, S * 0.22); at(parts.bronze, x, z, h + 0.6, S * 0.18, 0, 0.8, S * 0.18, 0.55, S * 0.2); }
      else at(parts.bronze, x, z, h, 0, 0, 0.8, S * 0.4, 0.45, S * 0.28);
    } else if (kind === 6) {                // a bubbler
      at(parts.steel, x, z, h, 0, 0, 0, 0.26, 0.92, 0.26);
    } else if (kind === 7) {                // a payphone
      at(parts.phone, x, z, h, 0, 0, 0, 0.8, 2.1, 0.5); col(parts.phone, KIOSK[1]);
      at(parts.kglass, x, z, h, 0, 0.26, 1.0, 0.5, 0.7, 0.02);
    } else if (kind === 8) {                // a stage: a dark deck and a white roof on four posts
      const L = a, D = b;
      at(parts.stage, x, z, h, 0, 0, 0, L, 0.6, D); col(parts.stage, KIOSK[1]);
      for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { at(parts.stage, x, z, h, cx * (L / 2 - 0.3), cz * (D / 2 - 0.3), 0, 0.22, 5.2, 0.22); col(parts.stage, KIOSK[4]); }
      at(parts.stage, x, z, h, 0, 0, 5.2, L + 1.2, 0.25, D + 1.2); col(parts.stage, KIOSK[4]);
    }
  }
}

// Footprints that walkers keep clear of (people.js), as rings in local metres: kiosks, the stage, planters, café
// tables with their chairs, artworks' plinths, payphones, garden beds. Light poles and bubblers are too thin to
// matter; benches are sat on.
export function plazaSolids(F) {
  const out = [];
  const rect = (x, y, fx, fy, L, D) => {
    const tx = fy, ty = -fx;                // along the facing's normal
    out.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([u, v]) => [x + tx * u * L / 2 + fx * v * D / 2, y + ty * u * L / 2 + fy * v * D / 2]));
  };
  const disc = (x, y, r) => out.push(Array.from({ length: 8 }, (_, k) => [x + Math.cos(k * Math.PI / 4) * r, y + Math.sin(k * Math.PI / 4) * r]).flat());
  for (const [kind, x, y, fx, fy, a, b] of F?.plaza || []) {
    if (kind === 1) rect(x, y, fx, fy, Math.max(2.4, a) + 0.4, Math.max(1.8, b) + 0.4);
    else if (kind === 8) rect(x, y, fx, fy, a, b);
    else if (kind === 3) disc(x, y, (a || 1.4) * 0.62);
    else if (kind === 4) disc(x, y, 0.95);
    else if (kind === 5) disc(x, y, (a || 1.2) * 0.62);
    else if (kind === 7) disc(x, y, 0.45);
  }
  for (const r of bedsDrawn || F?.beds || []) out.push(r);
  return out;
}
