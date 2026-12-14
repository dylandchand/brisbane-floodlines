// What stands at the CBD's kerbs besides the footpath furniture (footpath.json, from tools/cbd/streetlife.mjs):
// traffic signals where OSM maps them (posts at the stop lines, secondaries across the junction, mast arms over
// wide approaches, pedestrian lanterns with push buttons at signal crossings), street name blades at junctions,
// Council's parking signs and OSM's bollards. Instanced. The signals cycle (illustratively: a fixed two-phase
// cycle per junction, offset junction to junction, in real seconds whatever the flood's speed) and glow brighter
// after dark; traffic.js stops cars at their red lights through `signalGreen`. Scenery: the model never sees it.
import * as THREE from "three/webgpu";
import { uniform, uv, vec3, float, fract, floor, step, smoothstep, mix, max, abs, clamp, fwidth, instancedBufferAttribute, cameraPosition, positionWorld } from "three/tsl";
import { S } from "../sim/solver.js";
import { quality } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { standAt } from "./kerb.js";
import { city } from "./city.js";

let group = null, lamps = null, heads = [], lastT = -1;
const SHOW = 700;                        // m: hidden when the map camera is farther than this from its target

// ---- the signal cycle (seconds): phase 0 green, amber, all red; phase 1 the same. 100 s in all, as most CBD
// junctions ran on a weekday afternoon (Council's SCATS open data); amber 4 s, all red 2 s. ----
const GREEN = 44, AMBER = 4, ALLRED = 2, HALF = GREEN + AMBER + ALLRED, CYCLE = 2 * HALF;
const offsetOf = g => ((g * 2654435761) >>> 0) / 4294967296 * CYCLE;
// 0 green, 1 amber, 2 red, for a head of phase `ph` in group `g` at time t.
export function signalState(g, ph, t) {
  const c = ((t + offsetOf(g)) % CYCLE + CYCLE) % CYCLE - ph * HALF, u = (c + CYCLE) % CYCLE;
  return u < GREEN ? 0 : u < GREEN + AMBER ? 1 : 2;
}
export const signalGreen = (g, ph, t) => signalState(g, ph, t) === 0;
// Pedestrians: walk for the first 60% of the other phase's green, then a flashing red man to its amber's end.
function walkState(g, ph, t) {
  const c = ((t + offsetOf(g)) % CYCLE + CYCLE) % CYCLE - (1 - ph) * HALF, u = (c + CYCLE) % CYCLE;
  return u < GREEN * 0.6 ? 0 : u < GREEN + AMBER ? 1 : 2;   // 0 walk, 1 flashing don't walk, 2 don't walk
}

// Lamp colours: lit (linear, over 1 so they bloom) and dark lenses.
const LIT = [new THREE.Color(0.25, 2.6, 1.6), new THREE.Color(3.0, 1.35, 0.05), new THREE.Color(3.0, 0.12, 0.06)];
const DARK = [new THREE.Color(0.02, 0.06, 0.05), new THREE.Color(0.08, 0.05, 0.01), new THREE.Color(0.08, 0.015, 0.01)];
const PED_LIT = [new THREE.Color(0.25, 2.6, 1.4), new THREE.Color(3.0, 0.15, 0.08)];    // green walking man, red standing man
const PED_DARK = [new THREE.Color(0.02, 0.05, 0.04), new THREE.Color(0.07, 0.015, 0.01)];

export function buildStreetLife(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  lamps = null; heads = []; lastT = -1;
  const F = city.data?.footpath;
  if (S.scene !== "cbd" || !F?.signals) return;
  const low = quality === "low";
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0.2, ...o });
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const seg = low ? 6 : 10;
  const cyl = new THREE.CylinderGeometry(1, 1, 1, seg).translate(0, 0.5, 0);
  const disc = new THREE.CylinderGeometry(1, 1, 1, low ? 8 : 14).rotateX(Math.PI / 2);   // lying along local z

  // Parts: [position, heading, scale] (heading h turns local +z toward (sin h, cos h)), plus extra per-instance data.
  const P = { pole: [], arm: [], housing: [], board: [], rim: [], cleat: [], visor: [], lamp: [], ped: [], button: [], blade: [], plate: [], bollard: [], cap: [] };
  const put = (list, x, z, h, a, c, y, sx, sy, sz, extra) => {
    const cs = Math.cos(h), sn = Math.sin(h), px = x + a * cs + c * sn, pz = z - a * sn + c * cs;
    list.push([new THREE.Vector3(px, y, pz), h, new THREE.Vector3(sx, sy, sz), extra]);
  };

  // ---------- signals ----------
  for (const s of F.signals) {
    const x = s[0] - ox, z = s[1] - oz, y0 = standAt(x, z), arm = s[2];
    const hs = []; for (let k = 5; k < s.length; k += 5) hs.push(s.slice(k, k + 5));
    const veh = hs.some(h => h[0] !== 3);
    const used = [];                                 // headings taken on the post, and how high
    let top = veh ? 4.1 : 3.3;
    if (arm) top = 6.6;
    const pi = P.pole.length;
    put(P.pole, x, z, 0, 0, 0, y0, arm ? 0.12 : 0.057, top, arm ? 0.12 : 0.057);
    if (arm) {
      const h = Math.atan2(s[3], s[4]);              // local +z along the arm
      put(P.arm, x, z, h, 0, arm / 2, y0 + 6.3, 0.14, 0.14, arm);
    }
    for (const [type, fx, fz, g, ph] of hs) {
      const h = Math.atan2(fx, fz);
      if (type === 2) {                              // at the end of the arm, hanging under it
        const ax = x + s[3] * (arm - 0.3), az = z + s[4] * (arm - 0.3), yc = y0 + 4.95;
        signalHead(ax, az, h, yc, g, ph, 1.4);
        put(P.pole, ax, az, 0, 0, 0, yc + 1.2, 0.04, 0.05 + 6.3 - 4.95 - 1.2, 0.04);
        continue;
      }
      // Several heads facing about the same way on one post stack up it.
      let lift = 0; for (const [uh, ut] of used) if (Math.abs(Math.atan2(Math.sin(uh - h), Math.cos(uh - h))) < 0.6 && (ut === 3) === (type === 3)) lift += type === 3 ? 0.6 : -0.95;
      used.push([h, type]);
      if (type === 1) signalHead(x + fx * 0.2, z + fz * 0.2, h, y0 + 3.2 + lift, g, ph, 1);
      else {
        const yc = y0 + 2.2 + lift, px = x + fx * 0.2, pz = z + fz * 0.2;
        put(P.ped, px, pz, h, 0, 0, yc, 0.3, 0.56, 0.2);
        for (const [k, dy] of [[1, 0.41], [0, 0.15]]) {                 // red man above, walking man below
          heads.push({ ped: true, g, ph, i: P.lamp.length, k });
          put(P.lamp, px, pz, h, 0, 0.105, yc + dy, 0.1, 0.1, 0.02);
        }
        put(P.button, x - fx * 0.08, z - fz * 0.08, h, 0, 0, y0 + 0.88, 0.1, 0.24, 0.07);   // push button, 1 m up, on the footpath side
      }
      if (!arm && type === 3 && lift + 2.85 > top) top = lift + 2.85;
    }
    P.pole[pi][2].y = top;
  }
  // A three-aspect lantern at the top of its post (BCC BSD-4122: about 0.87 m tall, 200 mm lenses; 300 mm on mast
  // arms, s = 1.4): housing, a black target board with a white border, three lenses with visors.
  function signalHead(x, z, h, y, g, ph, s) {
    put(P.housing, x, z, h, 0, 0, y, 0.28 * s, 0.87 * s, 0.24 * s);
    if (!low) {
      put(P.rim, x, z, h, 0, -0.13 * s, y - 0.11 * s, 0.6 * s, 1.09 * s, 0.02);
      put(P.board, x, z, h, 0, -0.12 * s, y - 0.08 * s, 0.54 * s, 1.03 * s, 0.02);
    }
    for (let k = 0; k < 3; k++) {                                       // red, amber, green from the top
      const yc = y + (0.72 - k * 0.285) * s, st = 2 - k;
      heads.push({ ped: false, g, ph, i: P.lamp.length, k: st });
      put(P.lamp, x, z, h, 0, 0.125 * s, yc, 0.1 * s, 0.1 * s, 0.02);
      if (!low) put(P.visor, x, z, h, 0, 0.2 * s, yc + 0.1 * s, 0.24 * s, 0.015, 0.16 * s);
    }
  }

  // ---------- street name blades ----------
  const bladeData = [];
  for (const [lx, ly, ax, ay, bx, by, na, nb, onPole] of F.names) {
    const x = lx - ox, z = ly - oz, y0 = standAt(x, z);
    const base = onPole ? 4.55 : 2.75;
    if (!onPole) put(P.pole, x, z, 0, 0, 0, y0, 0.03, base + 0.3, 0.03);
    else put(P.pole, x, z, 0, 0, 0, y0 + 4.0, 0.03, base + 0.3 - 4.0, 0.03);
    [[ax, ay, na, 0], [bx, by, nb, 0.25]].forEach(([ux, uy, name, dy]) => {
      // Out from the post along the street (each blade turned toward the corner's own side), 100 mm letters.
      const L = Math.max(0.5, Math.min(1.15, 0.16 + name.length * 0.072)), h = Math.atan2(-uy, ux);   // local x along the street
      put(P.blade, x, z, h, 0.04 + L / 2, 0, y0 + base + dy, L, 0.2, 0.025);
      put(P.cleat, x, z, h, 0.06, 0, y0 + base + dy + 0.01, 0.08, 0.22, 0.05);
      bladeData.push(name.length, (name.length * 7.31 + name.charCodeAt(0)) % 97);
    });
  }

  // ---------- Council's parking signs ----------
  const plateKind = [];
  for (const s of F.psigns) {
    // Plates stand 35° to the kerb line, facing traffic approaching on this side (Council's spec: 20–45°). Keeping
    // left, that traffic comes from the +(tx, ty) side; (ux, uz) points to the road.
    const x = s[0] - ox, z = s[1] - oz, y0 = standAt(x, z), plates = s.slice(4);
    const ux = s[3], uz = -s[2], c = Math.cos(0.61), sn = Math.sin(0.61), h = Math.atan2(c * ux + sn * s[2], c * uz + sn * s[3]);
    put(P.pole, x, z, 0, 0, 0, y0, 0.03, 2.58 + (plates.length - 1) * 0.47, 0.03);
    plates.forEach((k, n) => {
      put(P.plate, x, z, h, 0, 0.035, y0 + 2.56 + (plates.length - 1 - n) * 0.47, 0.225, 0.45, 0.015);
      plateKind.push(k, n === plates.length - 1 ? 1 : 0);
    });
  }

  // ---------- bollards ----------
  for (let k = 0; k < F.bollards.length; k += 2) {
    const x = F.bollards[k] - ox, z = F.bollards[k + 1] - oz, y0 = standAt(x, z);
    put(P.bollard, x, z, 0, 0, 0, y0, 0.11, 1.0, 0.11);
    put(P.cap, x, z, 0, 0, 0, y0 + 0.9, 0.115, 0.06, 0.115);
  }

  // ---------- materials ----------
  const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
  const band = (lo, hi, x, w) => smoothstep(float(lo).sub(w), float(lo), x).mul(smoothstep(float(hi), float(hi).add(w), x).oneMinus());
  // Blades: white stand-in lettering on Council blue, glyphs on a 3 × 3 grid (as the shop signs in city.js) that
  // give way to solid blocks, then to an even tone, before they would crawl.
  const bladeMat = std({ color: 0x1d4f9c, roughness: 0.45, metalness: 0.1 });
  if (!low && bladeData.length) {
    const bd = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(bladeData), 2));
    const n = bd.x, seed = bd.y, U = uv().x.mul(n.add(2)).sub(1), fwL = max(fwidth(U), 0.001);
    const lid = floor(U), lx = fract(U).sub(0.1).div(0.8), ly = uv().y.sub(0.22).div(0.56);
    const gx = floor(clamp(lx, 0, 0.999).mul(3)), gy = floor(clamp(ly, 0, 0.999).mul(3));
    const cell = max(step(gx, 0.5), step(0.42, hash(lid.mul(9.1).add(gx.mul(1.7)).add(gy.mul(5.3)).add(seed))));
    const glyph = mix(float(1), cell, smoothstep(0.03, 0.06, fwL).oneMinus());
    const crisp = band(0.1, 0.9, fract(U), fwL).mul(step(0.12, hash(lid.add(seed.mul(3.1))))).mul(glyph);
    const ink = mix(float(0.42), crisp, smoothstep(0.08, 0.16, fwL).oneMinus())
      .mul(step(0, U)).mul(step(U, n)).mul(band(0.22, 0.78, uv().y, max(fwidth(uv().y), 0.01)));
    // Only the two broad faces carry lettering (the box's thin faces have the same uv).
    bladeMat.colorNode = mix(vec3(0.03, 0.16, 0.42), vec3(0.92, 0.93, 0.9), ink.mul(0.9));
  }
  // Parking plates: white, with a coloured border, a symbol and two lines of text (red, green or blue by type),
  // and an arrow under the bottom plate; fading to an even tint from afar.
  const plateMat = std({ color: 0xf4f4ef, roughness: 0.5, metalness: 0 });
  if (plateKind.length) {
    const pk = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(plateKind), 2));
    const kind = pk.x, bottom = pk.y;
    const ink = mix(mix(vec3(0.62, 0.04, 0.05), vec3(0.02, 0.38, 0.18), step(0.5, kind)), vec3(0.04, 0.2, 0.62), step(1.5, kind));
    if (low) plateMat.colorNode = mix(vec3(0.95, 0.95, 0.92), ink, float(0.3));
    else {
      const u = uv().x, v = uv().y, w = max(fwidth(v).mul(1.5), 0.004);
      const border = max(max(band(-1, 0.04, u, w), band(0.96, 2, u, w)), max(band(-1, 0.03, v, w), band(0.97, 2, v, w)));
      // A ring with a slash (red: no stopping), else a solid square letter block, in the top half.
      const dx = u.sub(0.5), dy = v.sub(0.72).mul(1.5), r = dx.mul(dx).add(dy.mul(dy)).sqrt();
      const ring = clamp(band(0.15, 0.2, r, w).add(band(-0.02, 0.02, dx.add(dy), w).mul(step(r, 0.17))), 0, 1);
      const block = band(0.38, 0.62, u, w).mul(band(0.57, 0.87, v, w));
      const symbol = mix(ring, block, step(0.5, kind));
      const lines = band(0.2, 0.8, u, w).mul(max(band(0.39, 0.45, v, w), band(0.27, 0.33, v, w)));
      const arrow = band(0.22, 0.78, u, w).mul(band(0.1, 0.14, v, w)).mul(bottom);
      const tone = max(max(border, symbol), max(lines, arrow));
      const far = smoothstep(18, 45, cameraPosition.sub(positionWorld).length());
      plateMat.colorNode = mix(vec3(0.95, 0.95, 0.92), ink, mix(tone, float(0.3), far));
    }
  }
  // Lamps: unlit, per-instance colour (lit or dark lens), brighter after dark.
  const lampMat = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  lampMat.colorNode = vec3(1).mul(uNight.mul(1.2).add(1));

  const make = (list, geo, mat, shadow = true) => {
    if (!list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, list.length), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    list.forEach(([p, h, s], k) => m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)));
    m.castShadow = shadow && !low; m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const dark = std({ color: 0x1c1f21, roughness: 0.55, metalness: 0.3 });
  make(P.pole, cyl, std({ color: 0x8d9296, roughness: 0.45, metalness: 0.6 }));
  make(P.arm, box.clone().translate(0, -0.5, 0), std({ color: 0x8d9296, roughness: 0.45, metalness: 0.6 }));
  make(P.housing, box, dark);
  make(P.rim, box, std({ color: 0xe8e8e2, roughness: 0.6, metalness: 0 }));
  make(P.board, box, std({ color: 0x141617, roughness: 0.7, metalness: 0 }));
  make(P.cleat, box.clone().translate(0, -0.5, 0), std({ color: 0xe8b511, roughness: 0.5, metalness: 0.1 }), false);
  make(P.visor, box, dark, false);
  make(P.ped, box, dark);
  make(P.button, box, std({ color: 0x3a3f43, roughness: 0.5, metalness: 0.4 }), false);
  make(P.blade, box.clone().translate(0, -0.5, 0), bladeMat);
  make(P.plate, box.clone().translate(0, -0.5, 0), plateMat);
  make(P.bollard, cyl, std({ color: 0x2b2f31, roughness: 0.5, metalness: 0.5 }));
  make(P.cap, cyl, std({ color: 0xb9bdbf, roughness: 0.3, metalness: 0.8 }), false);
  lamps = make(P.lamp, disc, lampMat, false);
  if (lamps) { for (let i = 0; i < P.lamp.length; i++) lamps.setColorAt(i, DARK[0]); }
  scene.add(group);
}

// Each frame: the aspects (a few times a second), and hiding it all from far off.
export function updateStreetLife(camera, target, walking) {
  if (!group) return;
  group.visible = walking || camera.position.distanceTo(target) < SHOW;
  if (!group.visible || !lamps) return;
  const t = performance.now() / 1000;
  if (t - lastT < 0.25) return;
  lastT = t;
  const blink = Math.floor(t * 2) % 2 === 0;
  for (const hd of heads) {
    let c;
    if (hd.ped) {
      const w = walkState(hd.g, hd.ph, t);
      const on = hd.k === 0 ? w === 0 : w === 2 || (w === 1 && blink);
      c = on ? PED_LIT[hd.k] : PED_DARK[hd.k];
    } else c = signalState(hd.g, hd.ph, t) === hd.k ? LIT[hd.k] : DARK[hd.k];
    lamps.setColorAt(hd.i, c);
  }
  lamps.instanceColor.needsUpdate = true;
}

// For console checks: counts of what was drawn.
export const streetLifeCounts = () => group ? group.children.map(m => m.count) : null;
export const streetLifeGroup = () => group;
