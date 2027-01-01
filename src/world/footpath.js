// What stands on the CBD's footpaths (footpath.json, built by tools/cbd/footpath.mjs): awnings where the 2019
// LiDAR saw them, bus shelters and stop poles, benches and bins from OpenStreetMap. Scenery: the model never sees
// it, and water rises past it. Kerb ramps' tactile pads are ground paint, drawn by streets.js.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { standAt as groundAt, kerbAt } from "./kerb.js";
import { groundAt as landAt, slopeAt, STEEP } from "./layout.js";
import { city } from "./city.js";
import { handAwning } from "./mainwalk/index.js";
import { indoors } from "./indoors.js";
import { footOf } from "./trees.js";
import { deckOver } from "./bridges.js";
import { awningLit, lampOn } from "./nightlight.js";
import { setAwnings } from "./cover.js";
import { uNight } from "../render/sky.js";
import { quality } from "../render/engine.js";
import { hideBeyond, forgetFar, SMALL } from "./farview.js";
import { floatBenches } from "./afloat.js";
import { shrubMesh } from "./leaves.js";
import { muddy } from "./highwater.js";
import { gustAt, uWindBend, uWindDir, uWindFlut, uWindTime } from "./wind.js";
import { laneStrings } from "./fishlane.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { vec2, vec3, float, positionLocal, positionGeometry, positionWorld, normalLocal, uv, texture, attribute, vertexColor, floor, fract, abs, max, min, length, atan, smoothstep, mix, fwidth, If, Fn, sin } from "three/tsl";
const TONE = attribute("tone", "vec3"), VCOL = vertexColor().rgb;   // one of each: things that share their nodes share a shader (highwater.js muddy)
let group = null;
// Light pole heads in the malls and squares, [x, head height, z, ground, strength] like props.js's lamps (strength 0.5), for the night light map.
export let plazaLamps = [];
let bedsDrawn = null;   // the garden beds drawn (some are left out); plazaSolids keeps walkers off these
// A whole-number hash in 0–1 (Hoskins' hash11), so an awning's posts don't depend on the order things are built in.
// Awnings' outer edges, a colour a strip: mostly dark, as in photographs of the streets. Which has which is made up.
const EDGES = ["#23282b", "#2b3134", "#1f3029", "#3a3f42", "#26303f", "#4c1f22", "#8f948f", "#cfc9ba"].map(c => new THREE.Color(c));
const hashOf = x => { let q = (x * 0.1031) % 1; q *= q + 33.33; q *= q + q; return q % 1; };
// Point in a flat ring [x0, y0, x1, y1, ...] (even-odd).
const inRing = (r, x, y) => {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  return c;
};

// The map puts a few bus shelters where the aerial photo saw a tree: those stand along the kerb by up to 6 m, clear of every
// trunk. Done once on the data, before anything reads it, so the people waiting there and the walker's obstacles follow.
export function clearStops(footpath, trees) {
  let moved = 0;
  // The trees in squares of 10 m: each stop, bench and bin asks only the nine round it.
  const at = (x, y) => Math.floor(x / 10) * 4096 + Math.floor(y / 10), squares = new Map();
  for (const t of trees || []) { const k = at(t[7] ?? t[0], t[8] ?? t[1]); (squares.get(k) || squares.set(k, []).get(k)).push(t); }
  const round = (x, y) => [-10, 0, 10].flatMap(i => [-10, 0, 10].flatMap(j => squares.get(at(x + i, y + j)) || []));
  for (const s of footpath?.stops || []) {
    const [x, y, ux, uy, shelter] = s; if (!shelter) continue;
    const near = round(x, y).map(t => [(t[7] ?? t[0]) - x, (t[8] ?? t[1]) - y]).filter(([dx, dy]) => dx * dx + dy * dy < 100).map(([dx, dy]) => [dx * uy - dy * ux, dx * ux + dy * uy]);
    const free = d => near.every(([a, b]) => Math.abs(a - d) > 2.5 || Math.abs(b) > 1.5);
    if (free(0)) continue;
    for (let d = 0.5; d <= 6; d += 0.5) { const k = free(d) ? d : free(-d) ? -d : 0; if (k) { s[0] = x + uy * k; s[1] = y - ux * k; moved++; break; } }
  }
  // Benches and bins the map has inside a big trunk's foot step straight out from it.
  const F = footpath?.furniture || [];
  for (const f of F) for (const t of round(f[0], f[1])) {
    const H = t[6] ? Math.min(45, Math.max(3, t[6])) : Math.min(24, Math.max(4.5, 2.2 * t[2] + 2.5)), r = footOf(t[9] === 3, H) + 0.55, x = t[7] ?? t[0], y = t[8] ?? t[1], dx = f[0] - x, dy = f[1] - y, d = Math.hypot(dx, dy);
    if (d < r) { const [ux, uy] = d > 0.05 ? [dx / d, dy / d] : [1, 0]; f[0] = x + ux * r; f[1] = y + uy * r; moved++; }
  }
  // And a bin mapped inside a bench stands beside it.
  for (const b of F) if (b[4] === 2) for (const f of F) {
    const dx = b[0] - f[0], dy = b[1] - f[1], d = Math.hypot(dx, dy);
    if (f[4] === 2 || d > 0.75) continue;
    const [ux, uy] = d > 0.05 ? [dx / d, dy / d] : [1, 0]; b[0] = f[0] + ux * 1.3; b[1] = f[1] + uy * 1.3; moved++;
  }
  return moved;
}

// Benches and bins mapped at the foot of a bank, which the model's 5 m cells smear over the path before it, stood tipped on the slope: they
// are moved down it to where the ground is nearly level, at most 5 m and never onto the road, or left out. In the list itself, so what is
// drawn, what stops the walker and what people walk round and sit on agree. Safe to repeat.
function offBanks(list, ox, oz) {
  if (!list) return;
  for (let q = list.length - 1; q >= 0; q--) {
    const f = list[q]; let x = f[0] - ox, z = f[1] - oz, n = 0;
    if (slopeAt(x, z) < STEEP / 2) continue;
    for (; n < 20 && slopeAt(x, z) >= STEEP / 3; n++) {
      const gx = landAt(x + 1, z) - landAt(x - 1, z), gz = landAt(x, z + 1) - landAt(x, z - 1), L = Math.hypot(gx, gz) || 1;
      x -= gx / L * 0.25; z -= gz / L * 0.25;
    }
    const k = kerbAt(x, z);
    if (slopeAt(x, z) < STEEP / 2 && !(k !== null && k < 0.6)) { list[q] = [x + ox, z + oz, ...f.slice(2)]; continue; }
    if (slopeAt(f[0] - ox, f[1] - oz) > STEEP) list.splice(q, 1);
  }
}

// Stops and furniture that can't be drawn where the map has them: inside a building (a station platform is mapped as one, stop and all),
// poking up through a deck, or, for tables and kiosks, on a bank. Out of the lists, as above.
function outOfWalls(F, ox, oz) {
  const inside = (x, y) => indoors(city.data.buildings, x, y), keep = (l, f) => { for (let q = (l?.length || 0) - 1; q >= 0; q--) if (!f(l[q])) l.splice(q, 1); };
  keep(F.stops, ([x, y]) => { const u = deckOver(x - ox, y - oz) - groundAt(x - ox, y - oz); return !inside(x, y) && !(u > -1 && u < 2.9); });
  keep(F.furniture, ([x, y]) => !inside(x, y));
  keep(F.plaza, ([kind, x, y]) => !((kind === 1 || kind === 4) && slopeAt(x - ox, y - oz) > STEEP));
}

export function buildFootpath(scene) {
  forgetFar(o => o.userData.far === "footpath");
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  const F = city.data?.footpath;
  plazaLamps = []; setAwnings([]);
  if (S.scene !== "cbd" || !F) return;
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  offBanks(F.furniture, ox, oz); outOfWalls(F, ox, oz);
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, ...o });
  // What the flood reaches wears its mud afterwards (highwater.js): plain things, and ones with a colour each (`tone`, set by make).
  const mud = o => muddy(std(o)), toned = o => { if (quality === "low") return std(o); const m = muddy(std(o), TONE); m.userData.tone = true; return m; };

  // ---------- bus stops, benches, bins: instanced boxes ----------
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const parts = { roof: [], glass: [], post: [], seat: [], bench: [], sign: [], bin: [], soffit: [], fascia: [], lamp: [], prop: [], rod: [], ad: [], adframe: [],
    kiosk: [], kglass: [], kroof: [], kband: [], mpole: [], mhead: [], planter: [], rplanter: [], soil: [], shrub: [], ttop: [], chair: [], upole: [], canopy: [],
    plinth: [], bronze: [], steel: [], phone: [], stage: [],
    kint: [], kshelf: [], counter: [], khouse: [], shutter: [], awning: [], ksign: [], grate: [], rgrate: [], bedwall: [], ring: [], mulch: [], rmulch: [], groundcover: [] };
  // ---------- awnings: level slabs off the wall, stepping with the street every 10 m or so ----------
  const covers = [];                            // what they shelter, for the rain (cover.js)
  F.awnings.forEach(([h, x0, y0, x1, y1, nx, ny, depth], a) => {
    const hand = handAwning(x0 - ox, y0 - oz, x1 - ox, y1 - oz);
    for (let k = 0, l = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(l / 10)); k < n; k++) {
      const s = (k + 0.5) / n, x = x0 + (x1 - x0) * s - ox, z = y0 + (y1 - y0) * s - oz, y = groundAt(x + nx * depth / 2, z + ny * depth / 2) + h;
      covers.push({ x, z, ux: (x1 - x0) / (l || 1), uz: (y1 - y0) / (l || 1), nx, nz: ny, len: l / n + 0.02, depth, y: y - 0.3, edge: y - 0.7, hand });
    }
    if (hand) return;   // drawn with its building (mainwalk/)
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 10)), hd = Math.atan2(nx, ny), lit = awningLit(a), edge = EDGES[Math.floor(hashOf(a * 2.7 + 5) * EDGES.length)];
    for (let k = 0; k < n; k++) {
      const s0 = k / n, s1 = (k + 1) / n, wx = x0 + (x1 - x0) * (s0 + s1) / 2 - ox, wz = y0 + (y1 - y0) * (s0 + s1) / 2 - oz;
      const len = L / n + 0.02, y = groundAt(wx + nx * depth / 2, wz + ny * depth / 2) + h;   // ground under its middle
      parts.soffit.push([new THREE.Vector3(wx + nx * depth / 2, y - 0.2, wz + ny * depth / 2), hd, new THREE.Vector3(len, 0.2, depth)]);
      parts.fascia.push([new THREE.Vector3(wx + nx * (depth - 0.05), y - 0.45, wz + ny * (depth - 0.05)), hd, new THREE.Vector3(len, 0.5, 0.1), edge]);
      // Downlights in the soffit every 2.4 m (the night light map, nightlight.js, throws their light on the pavement).
      const m = Math.max(1, Math.round(len / 2.4)), ux = (x1 - x0) / L, uz = (y1 - y0) / L;
      for (let i = 0; lit && i < m; i++) {
        const t = ((i + 0.5) / m - 0.5) * len;
        parts.lamp.push([new THREE.Vector3(wx + nx * depth / 2 + ux * t, y - 0.215, wz + ny * depth / 2 + uz * t), hd, new THREE.Vector3(0.22, 0.02, 0.22)]);
      }
      // What holds it up. Nearly all hang from the wall on tie rods every 3 m or so, from 1.6 m up the wall to the fascia, as in photographs
      // of the city's streets; the deepest (4.2 m and more) and one in eight of those from 2.4 m stand on posts along the outer edge, about
      // every 4 m, 0.3 m in from the fascia (a verandah on the kerb). (It was over half of them.) By rule, not seen: the LiDAR can't see
      // posts under an awning, and OSM maps none. Each piece of a strip has its own.
      const propped = depth >= 4.2 || (depth >= 2.4 && hashOf(a) < 0.125);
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
  setAwnings(covers);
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
      // An advertising panel at the open end (as Brisbane's shelters carry): a lit poster in a dark frame.
      at(parts.adframe, x, z, h, 1.85, -0.2, 0.3, 0.16, 1.9, 1.28);
      at(parts.ad, x, z, h, 1.85, -0.2, 0.38, 0.18, 1.74, 1.12);
      at(parts.seat, x, z, h, 0.4, -0.55, 0.42, 2.0, 0.06, 0.4);                         // the bench, on two legs
      for (const a of [-0.45, 1.25]) at(parts.post, x, z, h, a, -0.55, 0, 0.06, 0.42, 0.34);
    } else {
      at(parts.post, x, z, h, 0, 0.3, 0, 0.07, 2.6, 0.07);
      at(parts.sign, x, z, h, 0, 0.3, 2.15, 0.45, 0.4, 0.04);
    }
  }
  for (const [lx, ly, ux, uy, kind] of F.furniture) {
    const x = lx - ox, z = ly - oz, h = Math.atan2(-uy, ux);    // local x along the kerb, local +z away from the road
    if (kind !== 2) at(parts.bench, x, z, h, 0, 0, 0, 1, 1, 1);         // (3: a bench nobody sits on, seen.js)
    else at(parts.bin, x, z, h, 0, 0, 0, 1, 1, 1);
  }
  plazaFurniture(F.plaza || [], parts, at, ox, oz);
  // Strings of lights over Fish Lane: a slack cable as thin rods, a bulb every 0.9 m in the lanterns' own material, and one faint lamp a string for
  // the night light map, so they light the lane and the flood puts them out as it does the lanterns.
  for (const [x0, z0, h0, x1, z1, h1] of laneStrings) {
    const L = Math.hypot(x1 - x0, z1 - z0), g = groundAt((x0 + x1) / 2, (z0 + z1) / 2), sag = L * 0.09, on = t => new THREE.Vector3(x0 + (x1 - x0) * t, g + h0 + (h1 - h0) * t - sag * 4 * t * (1 - t), z0 + (z1 - z0) * t);
    for (let i = 0; i < 8; i++) parts.rod.push([on(i / 8), on((i + 1) / 8), 0.018]);
    for (let i = 1, n = Math.round(L / 0.9); i < n; i++) { const p = on(i / n); p.y -= 0.12; parts.mhead.push([p, 0, new THREE.Vector3(0.04, 0.09, 0.04)]); }
    const c = on(0.5); plazaLamps.push([c.x, c.y, c.z, g, 0.24]);
  }
  treePits(F.grates || [], parts, ox, oz);
  const make = (list, mat, shadow = true, geo = box) => {
    if (!list.length) return null;
    if (mat.userData.tone) { geo = geo.clone(); geo.setAttribute("tone", new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(l => (l[3] ? [l[3].r, l[3].g, l[3].b] : [1, 1, 1]))), 3)); }
    const m = new THREE.InstancedMesh(geo, mat, list.length), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    list.forEach(([p, h, s, c], k) => { m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)); if (c && !mat.userData.tone) m.setColorAt(k, c); });
    m.castShadow = shadow; m.receiveShadow = true;
    group.add(m);
    // Small things (benches, bins, posts, planters, café tables, tree grates) aren't drawn once the camera is over
    // SMALL from all of them (farview.js): a pixel or two from there. Awnings, shelters' roofs, kiosks and the lights
    // that glow after dark stay.
    if (!BIG.has(list)) { m.userData.far = "footpath"; hideBeyond(m, SMALL); }
    return m;
  };
  const BIG = new Set([parts.roof, parts.soffit, parts.fascia, parts.lamp, parts.kiosk, parts.kglass, parts.kband, parts.kroof, parts.mhead, parts.stage]);
  make(parts.roof, std({ color: 0xdfe2e4, roughness: 0.5, metalness: 0.3 }));
  // (The undersides were nearly white and took the sky's blue: a street of pale blue glass.)
  make(parts.soffit, std({ color: 0x8b8378, roughness: 0.85 }));
  make(parts.fascia, toned({ color: 0xffffff, roughness: 0.6, metalness: 0 }));
  const down = std({ color: 0xe8e6e0, roughness: 0.4 });
  down.emissiveNode = vec3(1, 0.86, 0.66).mul(uNight.mul(4));
  make(parts.lamp, down, false);
  // Shelter glass: see-through, a faint grey-green tint; it neither casts shadows nor hides what's behind it.
  make(parts.glass, std({ color: 0xa9c2c4, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false }), false);
  make(parts.post, mud({ color: 0x3a3f44, roughness: 0.5, metalness: 0.4 }));
  // Shelter posters: a picture in the top two thirds (its colours by panel) over a pale strip, backlit, brighter after
  // dark. Made up: no source says what each shelter advertises.
  make(parts.adframe, mud({ color: 0x2f3438, roughness: 0.5, metalness: 0.3 }));
  const ad = std({ color: 0x202224, roughness: 0.25, metalness: 0 });
  ad.emissiveNode = Fn(() => {
    const k = fract(floor(positionWorld.x.mul(0.37)).mul(0.713).add(floor(positionWorld.z.mul(0.37)).mul(0.291)).mul(13.7)), y = uv().y;
    const hue = mix(mix(vec3(0.95, 0.42, 0.22), vec3(0.22, 0.55, 0.95), smoothstep(0.3, 0.35, k)), vec3(0.95, 0.8, 0.25), smoothstep(0.65, 0.7, k));
    const pic = mix(hue, hue.mul(0.45), smoothstep(0.55, 0.9, fract(uv().x.mul(1.7).add(y.mul(1.3)).add(k))));
    const face = mix(vec3(0.92, 0.94, 0.96), pic, smoothstep(0.3, 0.33, y));
    return face.mul(uNight.mul(0.5).add(0.22));   // (at 1.4 the whole panel burnt out and glared across the street)
  })();
  make(parts.ad, ad, false);
  make(parts.prop, std({ color: 0x3b4441, roughness: 0.55, metalness: 0.3 }));
  // Tie rods: a thin box from the wall to the fascia, turned along the rod. Too thin to matter to the sun's shadows.
  if (parts.rod.length) {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std({ color: 0x4a5056, roughness: 0.5, metalness: 0.5 }), parts.rod.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), c = new THREE.Vector3(), sc = new THREE.Vector3();
    parts.rod.forEach(([a0, a1, thick = 0.04], k) => { d.subVectors(a1, a0); const L = d.length(); q.setFromUnitVectors(Y, d.normalize()); m.setMatrixAt(k, M.compose(c.addVectors(a0, a1).multiplyScalar(0.5), q, sc.set(thick, L, thick))); });
    m.receiveShadow = true;
    group.add(m);
  }
  make(parts.seat, mud({ color: 0x8a6a48, roughness: 0.85 }));
  const benches = make(parts.bench, quality === "low" ? std({ color: 0xffffff, vertexColors: true, roughness: 0.75 }) : muddy(std({ color: 0xffffff, roughness: 0.75 }), VCOL), true, benchGeometry());
  floatBenches(benches, parts.bench);
  make(parts.sign, std({ color: 0xf1c400, roughness: 0.6 }));
  make(parts.bin, quality === "low" ? std({ color: 0xffffff, vertexColors: true, roughness: 0.6 }) : muddy(std({ color: 0xffffff, roughness: 0.55, metalness: 0.15 }), VCOL), true, binGeometry());
  // Malls and squares (footpath.json plaza and beds).
  const cyl = (n = 12) => new THREE.CylinderGeometry(1, 1, 1, n).translate(0, 0.5, 0);
  const white = toned({ color: 0xffffff });
  make(parts.kiosk, white);
  make(parts.kglass, std({ color: 0x27333a, roughness: 0.15, metalness: 0.5 }));
  make(parts.kband, white, false);
  make(parts.kroof, std({ color: 0xe9ebea, roughness: 0.6, metalness: 0.2 }));
  make(parts.mpole, mud({ color: 0x3b4540, roughness: 0.5, metalness: 0.25 }), true, cyl(10));
  const head = std({ color: 0xf2efe6, roughness: 0.3 });
  head.emissiveNode = vec3(1, 0.86, 0.64).mul(uNight.mul(3.2).mul(lampOn(positionWorld)).add(0.15));
  make(parts.mhead, head, false, cyl(10));
  make(parts.planter, mud({ color: 0xb7b2a6, roughness: 0.9 }));
  make(parts.rplanter, mud({ color: 0xb7b2a6, roughness: 0.9 }), true, cyl(16));
  make(parts.soil, std({ color: 0x3d3226, roughness: 1 }), false);
  // The planters' shrubs: sprays of leaves on computers (leaves.js), a plain ball on phones.
  if (quality === "low" || !parts.shrub.length) make(parts.shrub, std({ color: 0xffffff, roughness: 0.85 }), true, new THREE.IcosahedronGeometry(1, 1).translate(0, 1, 0));
  else {
    const list = parts.shrub.flatMap(([p, h, s, c], k) => [[p.clone().setY(p.y + 0.12), h, new THREE.Vector3(s.x * 1.12, s.y * 1.35, s.x * 1.12), c],
      ...[0, 1, 2, 3].map(j => { const a = h + Math.PI / 4 + j * Math.PI / 2, q = 0.74 + 0.2 * hashOf(k * 3.3 + j), r = s.x * (0.5 + 0.18 * hashOf(k + j * 7.1)); return [new THREE.Vector3(p.x + Math.sin(a) * s.x * q, p.y + 0.12, p.z + Math.cos(a) * s.x * q), a, new THREE.Vector3(r, r * 1.05, r), c]; })]);
    const m = shrubMesh(list); m.name = "planter shrubs"; m.userData.far = "footpath"; hideBeyond(m, SMALL); group.add(m);
  }
  make(parts.ttop, mud({ color: 0xd9d6cf, roughness: 0.5, metalness: 0.3 }), false, cyl(20));
  make(parts.chair, toned({ color: 0xffffff, roughness: 0.45, metalness: 0.35, side: THREE.DoubleSide }), false, chairGeometry());
  make(parts.upole, mud({ color: 0xcfcac0, roughness: 0.5, metalness: 0.4 }), false, cyl(6));
  make(parts.canopy, umbrellaCloth(std({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide })), true, umbrellaGeometry());
  make(parts.plinth, mud({ color: 0xa9a294, roughness: 0.9 }));
  make(parts.bronze, std({ color: 0x5b4630, roughness: 0.35, metalness: 0.8 }), true, new THREE.IcosahedronGeometry(1, 1).translate(0, 1, 0));
  make(parts.steel, mud({ color: 0x9aa0a4, roughness: 0.35, metalness: 0.8 }));
  make(parts.phone, toned({ color: 0xffffff, roughness: 0.5, metalness: 0.2 }));
  make(parts.stage, std({ color: 0xffffff, roughness: 0.7 }));
  kioskMeshes(parts, make, std);
  pitMeshes(parts, make, std);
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
    if (kind === 1) {
      // A kiosk: a panelled base under a stone counter on its front (the side it faces), the serving opening above
      // it with a lit interior and a shelf of goods behind, a roller shutter that comes down after dark under its
      // housing, a striped awning over the counter, glass sides, a sign band with what it sells, a flat roof.
      const L = Math.max(2.4, a), D = Math.max(1.8, b), c = KIOSK[Math.floor(hs * KIOSK.length)], f = D / 2;
      at(parts.kiosk, x, z, h, 0, 0, 0, L, 1.0, D); col(parts.kiosk, c);
      at(parts.kiosk, x, z, h, 0, 0, 0, L + 0.02, 0.12, D + 0.02); col(parts.kiosk, KIOSK[1]);             // kickplate
      at(parts.counter, x, z, h, 0, f + 0.12, 1.0, L + 0.1, 0.05, 0.42);
      at(parts.kint, x, z, h, 0, 0, 1.0, L - 0.16, 1.3, D - 0.16);
      at(parts.kshelf, x, z, h, 0, -f + 0.3, 1.0, L - 0.4, 1.15, 0.3);
      for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { at(parts.kiosk, x, z, h, cx * (L / 2 - 0.05), cz * (f - 0.05), 1.0, 0.1, 1.3, 0.1); col(parts.kiosk, c); }
      at(parts.kiosk, x, z, h, 0, -f + 0.03, 1.0, L, 1.3, 0.06); col(parts.kiosk, c);                         // back wall
      for (const s of [-1, 1]) at(parts.kglass, x, z, h, s * (L / 2 - 0.03), 0, 1.0, 0.04, 1.3, D - 0.2);     // glass sides
      at(parts.khouse, x, z, h, 0, f - 0.12, 2.3, L, 0.2, 0.26);
      at(parts.shutter, x, z, h, 0, f - 0.04, 2.3, L - 0.2, 1.3, 0.03);
      at(parts.awning, x, z, h, 0, f, 2.08, L + 0.06, 0.32, 0.85); col(parts.awning, c);
      at(parts.ksign, x, z, h, 0, 0, 2.5, L + 0.08, 0.38, D + 0.08); col(parts.ksign, c);
      parts.ksign[parts.ksign.length - 1][4] = Math.abs(a - 4.6) < 0.05 && Math.abs(b - 3.2) < 0.05 ? INFO : Math.floor(hashOf(lx * 3.1 + ly) * (WORDS.length - 1));
      at(parts.kroof, x, z, h, 0, 0, 2.88, L + 0.5, 0.12, D + 0.5);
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
      if (a < 10) {                         // under an awning (a + 10): no umbrella
        at(parts.upole, x, z, h, 0, 0, 0, 0.03, 2.45, 0.03);
        at(parts.canopy, x, z, h, 0, 0, 2.05, 1.25, 0.45, 1.25); col(parts.canopy, UMBRELLA[Math.round(a) % UMBRELLA.length]);
      }
      const n = b || 3;
      // Bistro chairs (chairGeometry), each turned a little off true, all of one kind per table.
      const cc = CHAIR[Math.floor(hashOf(lx * 5.3 + ly * 1.7) * CHAIR.length)];
      for (let k = 0; k < n; k++) {
        const t = h + Math.PI * 0.25 + k * Math.PI * 2 / n, cx = Math.sin(t) * 0.66, cz = Math.cos(t) * 0.66;
        at(parts.chair, x + cx, z + cz, t + (hashOf(k * 7.7 + lx) - 0.5) * 0.5, 0, 0, 0, 1, 1, 1); col(parts.chair, cc);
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

// ---------- kiosks ----------
// What a kiosk sells, on its sign band (front and back); the visitor information office in the mall says so.
const WORDS = ["COFFEE", "NEWSAGENCY", "GELATO", "FLOWERS", "JUICE BAR", "KEYS CUT", "INFORMATION"], INFO = WORDS.length - 1;
let signTex = null;
function signAtlas() {
  if (signTex) return signTex;
  const cw = 512, ch = 64, cv = document.createElement("canvas"); cv.width = cw; cv.height = ch * WORDS.length;
  const x = cv.getContext("2d");
  x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
  WORDS.forEach((w, k) => {
    x.font = 'bold 44px "Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
    const m = x.measureText(w).width, sc = Math.min(1, (cw * 0.84) / Math.max(1, m));
    x.save(); x.translate(cw / 2, k * ch + ch / 2 + 2); x.scale(sc, 1); x.fillText(w, 0, 0); x.restore();
  });
  signTex = new THREE.CanvasTexture(cv);
  signTex.colorSpace = THREE.SRGBColorSpace; signTex.anisotropy = 8; signTex.flipY = false;
  return signTex;
}
// A sheet sloping from the wall (z 0, y 1) out to its edge (z 1, y 0.3), with a valance hanging 0.3 below that
// edge, in a unit box: scaled to the awning's length, drop and reach.
function awningGeometry() {
  const g = new THREE.BufferGeometry(), P = [], N = [], U = [];
  const quad = (a, b, c, d, n, v0, v1) => { P.push(...a, ...b, ...c, ...a, ...c, ...d); for (let k = 0; k < 6; k++) N.push(...n); U.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1); };
  const sl = new THREE.Vector3(0, 1, 0.7).normalize().toArray();
  quad([-0.5, 1, 0], [0.5, 1, 0], [0.5, 0.3, 1], [-0.5, 0.3, 1], sl, 0, 0.8);
  quad([-0.5, 0.3, 1], [0.5, 0.3, 1], [0.5, 0, 1], [-0.5, 0, 1], [0, 0, 1], 0.8, 1);
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  return g;
}
function kioskMeshes(parts, make, std) {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  make(parts.counter, std({ color: 0xd8d3c8, roughness: 0.35 }));
  // Inside: warm walls lit a little by day, brighter after dark (shutters down by then, so it glows round them).
  // (Drawn from inside: its back faces, so from the counter you see its far walls, floor and ceiling.)
  const inner = std({ color: 0x8a7560, roughness: 0.9, side: THREE.BackSide });
  inner.emissiveNode = vec3(1, 0.85, 0.62).mul(float(0.08).add(uNight.mul(0.1)));
  make(parts.kint, inner, false);
  // A shelf of goods: rows of packets in muted colours.
  const shelf = std({ color: 0xffffff, roughness: 0.8 });
  shelf.colorNode = Fn(() => {
    const q = positionGeometry, row = floor(q.y.mul(4)), slot = floor(q.x.mul(26).add(row.mul(0.37)));
    const h = fract(slot.mul(0.1031).add(row.mul(0.7)).mul(43.7).fract().mul(17.3));
    const raw = mix(mix(vec3(0.55, 0.22, 0.18), vec3(0.2, 0.32, 0.45), h), vec3(0.75, 0.66, 0.42), fract(h.mul(3.1)));
    const goods = mix(raw, vec3(raw.dot(vec3(0.3, 0.55, 0.15))), 0.35).mul(0.72);   // muted: a quilt of bright packets read as a toy
    const plank = smoothstep(0.0, 0.06, fract(q.y.mul(4))).oneMinus();
    return mix(goods, vec3(0.3, 0.24, 0.18), plank.max(abs(normalLocal.z).lessThan(0.5).select(1, 0)));
  })();
  make(parts.kshelf, shelf, false);
  make(parts.khouse, std({ color: 0x9a9fa2, roughness: 0.4, metalness: 0.6 }));
  // The roller shutter: ribbed steel hanging from its housing, rolled up by day (a few slats showing), down after
  // dark. Its box hangs from its top (y 0 at the housing), so it shortens upward.
  const sg = box.clone().translate(0, -1, 0);
  const shut = std({ color: 0xb4b8b9, roughness: 0.5, metalness: 0.55 });
  const drop = mix(float(0.06), float(1), smoothstep(0.4, 0.6, uNight));
  // positionNode comes after instancing (three r187), so the drop is taken off in the box's own units (1.3 m tall).
  shut.positionNode = vec3(positionLocal.x, positionLocal.y.sub(positionGeometry.y.mul(1.3).mul(drop.oneMinus())), positionLocal.z);
  shut.colorNode = vec3(0.71, 0.72, 0.73).mul(smoothstep(0.0, 0.2, abs(fract(positionWorld.y.div(0.075)).sub(0.5))).mul(0.25).add(0.75));
  make(parts.shutter, shut, true, sg);
  // Each kiosk's own colour goes in an attribute of its own (`kcol`), not the instance colour, which three multiplies
  // into the whole colour: the white stripes and letters must stay white.
  const own = (list, geo, mat, extra) => {
    if (!list.length) return;
    const g = geo.clone(), m = new THREE.InstancedMesh(g, mat, list.length), kc = new Float32Array(list.length * 3);
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    list.forEach(([p, h, sc, c], k) => { m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), sc)); c.toArray(kc, k * 3); });
    g.setAttribute("kcol", new THREE.InstancedBufferAttribute(kc, 3));
    extra?.(g);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  };
  // Striped canvas: the kiosk's colour and white, eleven stripes along it (0.4–0.6 m).
  const aw = std({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide });
  aw.colorNode = mix(attribute("kcol", "vec3"), vec3(0.93, 0.91, 0.86), fract(uv().x.mul(11)).lessThan(0.5).select(1, 0));
  own(parts.awning, awningGeometry(), aw);
  // Sign bands, lettered on the front and back from the atlas (white on the kiosk's colour); a word per kiosk.
  const tex = signAtlas(), sm = std({ color: 0xffffff, roughness: 0.6 });
  const ink = Fn(() => {
    const t = uv(), w = attribute("word", "float");
    const inside = abs(normalLocal.z).greaterThan(0.5).and(t.x.greaterThan(0.04)).and(t.x.lessThan(0.96)).and(t.y.greaterThan(0.1)).and(t.y.lessThan(0.9));
    const a = texture(tex, vec2(t.x.sub(0.04).div(0.92), float(1).sub(t.y.sub(0.1).div(0.8)).add(w).div(WORDS.length))).a;
    return inside.select(a, float(0));
  })();
  sm.colorNode = mix(attribute("kcol", "vec3"), vec3(0.96, 0.95, 0.9), ink);
  sm.emissiveNode = vec3(1, 0.95, 0.85).mul(ink.mul(uNight.mul(0.9)));
  own(parts.ksign, box, sm, g => g.setAttribute("word", new THREE.InstancedBufferAttribute(new Float32Array(parts.ksign.map(it => it[4] ?? 0)), 1)));
}
const CHAIR = [0xa9adb0, 0x2c2e30, 0x7d5a3c, 0xc9c2b4, 0x355345].map(c => new THREE.Color(c));
// A street bench, 1.8 m long, its back on +z: hardwood slats, each a little its own tone, on two dark cast legs with arms.
let benchGeo = null;
function benchGeometry() {
  if (benchGeo) return benchGeo;
  const parts = [], c = new THREE.Color(), put = (sx, sy, sz, x, y, z, tilt, col) => {
    const g = new THREE.BoxGeometry(sx, sy, sz).rotateX(tilt).translate(x, y, z), n = g.attributes.position.count; c.set(col);
    g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3)); parts.push(g);
  };
  const wood = ["#8a6642", "#7d5b39", "#94704a", "#836040"];
  for (let k = 0; k < 5; k++) put(1.8, 0.03, 0.078, 0, 0.445 + 0.006 * Math.abs(k - 2), -0.2 + k * 0.094, 0, wood[k % 4]);
  for (let k = 0; k < 4; k++) put(1.8, 0.078, 0.028, 0, 0.545 + k * 0.096, 0.232 + k * 0.024, 0.24, wood[(k + 2) % 4]);
  for (const x of [-0.72, 0.72]) {
    put(0.045, 0.43, 0.05, x, 0.215, -0.17, -0.1, "#2c3134"); put(0.045, 0.92, 0.05, x, 0.45, 0.235, 0.2, "#2c3134"); put(0.045, 0.045, 0.44, x, 0.41, 0.0, 0, "#2c3134");
    put(0.05, 0.035, 0.44, x, 0.665, 0.04, 0, "#2c3134"); put(0.045, 0.24, 0.04, x, 0.55, -0.16, 0, "#2c3134");
  }
  return (benchGeo = mergeGeometries(parts));
}
// A street bin, 0.56 m square with rounded corners and 1.06 m high: a slatted body on a dark plinth, a steel band, an opening front and
// back under a domed steel hood. (A plain pattern of our own, not any one maker's.)
let binGeo = null;
function binGeometry() {
  if (binGeo) return binGeo;
  const parts = [], c = new THREE.Color();
  const tint = (g, col) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute("uv"); c.set(col); g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => [c.r, c.g, c.b]).flat(), 3)); parts.push(g); };
  // A rounded square `w` across from y0 to y1, drawn in to `top` of its width at the upper end.
  const slab = (w, y0, y1, col, top = 1, lid = true) => {
    const r = 0.09, q = w / 2 - r, ring = [], v = [];
    for (const [sx, sz, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let k = 0; k < 3; k++) { const a = (a0 + k / 2) * Math.PI / 2; ring.push([sx * q + r * Math.cos(a), sz * q + r * Math.sin(a)]); }
    for (let k = 0; k < 12; k++) {
      const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % 12];
      v.push(ax, y0, az, ax * top, y1, az * top, bx * top, y1, bz * top, ax, y0, az, bx * top, y1, bz * top, bx, y0, bz);
      if (lid) v.push(0, y1, 0, bx * top, y1, bz * top, ax * top, y1, az * top);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3)); g.computeVertexNormals(); tint(g, col);
  };
  slab(0.5, 0, 0.07, "#1c1f21"); slab(0.56, 0.07, 0.74, "#2c3a36"); slab(0.575, 0.7, 0.745, "#9aa1a5"); slab(0.5, 0.745, 0.93, "#141617");
  slab(0.58, 0.92, 0.965, "#8d9498"); slab(0.58, 0.965, 1.06, "#8d9498", 0.62);
  const put = (sx, sy, sz, x, y, z, col) => tint(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), col);
  for (const s of [-1, 1]) {
    for (let k = -2; k <= 2; k++) { put(0.05, 0.56, 0.012, k * 0.078, 0.39, s * 0.285, "#3a4a45"); put(0.012, 0.56, 0.05, s * 0.285, 0.39, k * 0.078, "#3a4a45"); }
    put(0.012, 0.19, 0.4, s * 0.272, 0.835, 0, "#8d9498");                                                    // closed sides; open front and back
    for (const e of [-1, 1]) put(0.09, 0.19, 0.012, e * 0.2, 0.835, s * 0.272, "#8d9498");
  }
  return (binGeo = mergeGeometries(parts));
}
// The cloth stirs: the whole canopy gives a little with the wind, and a ripple runs round its edge.
function umbrellaCloth(m) {
  const P = positionLocal, edge = positionGeometry.xz.dot(positionGeometry.xz).min(1.2), at = P.x.mul(0.9).add(P.z.mul(1.3)), gust = gustAt(P.x, P.z);
  const give = uWindBend.mul(1.4).add(sin(uWindTime.mul(1.9).add(at.mul(0.3))).mul(uWindFlut).mul(0.3)).mul(gust);
  m.positionNode = P.add(vec3(uWindDir.x.mul(give), sin(uWindTime.mul(4.7).add(at.mul(4))).add(sin(uWindTime.mul(7.3).sub(at.mul(6.1))).mul(0.4)).mul(uWindFlut).mul(0.6).mul(edge).mul(gust), uWindDir.y.mul(give)));
  return m;
}
// A café umbrella of radius 1 and height 1: eight panels sagging between their ribs, a drop round the edge, a cap over the vent.
let umbrellaGeo = null;
function umbrellaGeometry() {
  if (umbrellaGeo) return umbrellaGeo;
  const v = [], P = (r, k, y) => [r * Math.sin(k * Math.PI / 4), y, r * Math.cos(k * Math.PI / 4)], tri = (a, b, c) => v.push(...a, ...b, ...c), quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  const ring = [[0.16, 0.86, 0.85], [0.55, 0.46, 0.4], [1, 0, -0.05]];   // radius, height at a rib, height between ribs
  for (let k = 0; k < 16; k++) {
    const q = 0.93, A = (j, i) => { const mid = (k + i) % 2, [r, y0, y1] = ring[j]; return P(mid ? r * (j === 2 ? q : 0.96) : r, (k + i) / 2, mid ? y1 : y0); };
    for (let j = 0; j < 2; j++) quad(A(j, 0), A(j + 1, 0), A(j + 1, 1), A(j, 1));
    const a = A(2, 0), b = A(2, 1); quad(a, [a[0], a[1] - 0.26, a[2]], [b[0], b[1] - 0.26, b[2]], b);
    tri([0, 1.12, 0], P(0.26, k / 2, 0.88), P(0.26, (k + 1) / 2, 0.88));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(v.length / 3 * 2), 2)); g.computeVertexNormals();
  return (umbrellaGeo = g);
}

// A bistro chair, 1 m units: a round seat on four thin legs, the back two running up to a curved backrest (on +z,
// away from the table).
let chairGeo = null;
function chairGeometry() {
  if (chairGeo) return chairGeo;
  const parts = [new THREE.CylinderGeometry(0.21, 0.2, 0.035, 20).translate(0, 0.46, 0)];
  for (const [x, z, top] of [[-0.15, -0.14, 0.45], [0.15, -0.14, 0.45], [-0.15, 0.15, 0.86], [0.15, 0.15, 0.86]])
    parts.push(new THREE.CylinderGeometry(0.013, 0.013, top, 6).translate(x, top / 2, z));
  parts.push(new THREE.CylinderGeometry(0.22, 0.22, 0.13, 16, 1, true, -1.05, 2.1).translate(0, 0.76, -0.04));
  parts.push(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 16, 1, true, -1.05, 2.1).translate(0, 0.6, -0.04));
  for (const p of parts) { p.deleteAttribute("uv"); }
  return (chairGeo = mergeGeometries(parts.map(p => p.toNonIndexed())));
}

// ---------- tree pits (footpath.json grates, tools/cbd/plazas.mjs) ----------
// [kind, x, y, bearing°, size, crown radius]: 1 a square grate, 2 a raised square bed (the mall), 3 a raised round bed
// (park paving), 4 a round grate. On phones the smallest crowns are thinned (props.js), so their pits are left out.
const SHRUBS = [0x51713a, 0x3f5f30, 0x6a7f3c, 0x5c6e46, 0x7a8a4a].map(c => new THREE.Color(c));
function treePits(list, parts, ox, oz) {
  const low = quality === "low";
  const put = (lst, x, z, h, a, c, y, sx, sy, sz) => { const cs = Math.cos(h), sn = Math.sin(h); lst.push([new THREE.Vector3(x + a * cs + c * sn, y, z - a * sn + c * cs), h, new THREE.Vector3(sx, sy, sz)]); };
  for (const [kind, lx, ly, deg, size, R] of list) {
    if (low && R < 3) continue;
    const x = lx - ox, z = ly - oz, h = -deg * Math.PI / 180, hs = hashOf(lx * 7.3 + ly * 3.1);
    if (kind === 1 || kind === 4) {
      // Flush with the paving: its top 2 cm up, its body sunk so a slope doesn't lift an edge.
      // None on a bank: laid flat there it stands out of the slope on one side.
      const g = groundAt(x, z), q = size / 2;
      if (Math.max(Math.abs(groundAt(x + q, z) - groundAt(x - q, z)), Math.abs(groundAt(x, z + q) - groundAt(x, z - q))) > 0.25) continue;
      put(kind === 1 ? parts.grate : parts.rgrate, x, z, h, 0, 0, g - 0.06, size, 0.08, size);
      continue;
    }
    // A raised bed: its top level 0.45 m over the highest paving round it, its walls down past the lowest.
    const r = size / 2;
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 9; k++) { const a = k * Math.PI / 4, d = k === 8 ? 0 : r; const g = groundAt(x + Math.cos(a) * d, z + Math.sin(a) * d); lo = Math.min(lo, g); hi = Math.max(hi, g); }
    // None across a drop: on the edge of a cliff or a bank its walls hung down the face like a tall drum (93 of the raised beds).
    if (hi - lo > 1) continue;
    const top = hi + 0.45, y0 = lo - 0.1, H = top - y0;
    if (kind === 2) {
      const t = 0.32;
      for (const s of [-1, 1]) { put(parts.bedwall, x, z, h, s * (r - t / 2), 0, y0, t, H, size); put(parts.bedwall, x, z, h, 0, s * (r - t / 2), y0, size - 2 * t, H, t); }
      put(parts.mulch, x, z, h, 0, 0, y0, size - 2 * t + 0.02, H - 0.08, size - 2 * t + 0.02);
    } else {
      put(parts.ring, x, z, h, 0, 0, y0, r, H, r);
      put(parts.rmulch, x, z, h, 0, 0, y0, r * 0.9, H - 0.08, r * 0.9);
    }
    // Low planting round the trunk: three to five clumps, kept off the trunk.
    const n = 3 + Math.floor(hs * 3), inner = kind === 2 ? r - 0.32 : r * 0.86;
    for (let k = 0; k < n; k++) {
      const a = (k + hashOf(k * 3.3 + lx)) * Math.PI * 2 / n, d = inner * (0.55 + 0.25 * hashOf(k + ly)), cr = Math.min(0.42, inner * 0.38) * (0.75 + 0.4 * hashOf(k * 1.9 + lx));
      parts.groundcover.push([new THREE.Vector3(x + Math.cos(a) * d, top - 0.12, z + Math.sin(a) * d), a, new THREE.Vector3(cr, cr * (0.45 + 0.35 * hashOf(k + lx * 0.3)), cr), SHRUBS[Math.floor(hashOf(k * 5 + ly) * SHRUBS.length)]]);
    }
  }
}
// The grate's own pattern on its top face (positionGeometry: a unit box, x and z −½ … ½): a frame, a ring of radial
// slots, bars between, and the soil and mulch round the trunk in the middle. Fades to its average before it would
// shimmer.
function grateMaterial(std, round) {
  // Weathered cast iron (rough, little metal: at 0.45 it mirrored the dull sky and the slots vanished in it).
  const m = std({ color: 0xffffff, roughness: 0.7, metalness: 0.15 });
  m.colorNode = Fn(() => {
    const q = positionGeometry.xz, r = round ? length(q).mul(2) : max(abs(q.x), abs(q.y)).mul(2), rr = length(q).mul(2);
    const fw = max(fwidth(rr), 1e-4), fine = smoothstep(0.02, 0.06, fw).oneMinus();
    const iron = vec3(0.13, 0.12, 0.105), gap = vec3(0.04, 0.032, 0.026), soil = vec3(0.21, 0.16, 0.11);
    const a = atan(q.y, q.x).div(Math.PI * 2).add(0.5);
    const slot = smoothstep(0.32, 0.38, abs(fract(a.mul(round ? 28 : 32)).sub(0.5)).mul(2)).oneMinus();
    const ringBar = smoothstep(0.02, 0.035, abs(rr.sub(0.62))).oneMinus();
    const inField = smoothstep(0.36, 0.38, rr).mul(smoothstep(0.86, 0.88, r).oneMinus());
    let c = mix(iron, gap, slot.mul(inField).mul(ringBar.oneMinus()));
    c = mix(c, soil, smoothstep(0.33, 0.36, rr).oneMinus());
    c = mix(mix(iron, soil, 0.35), c, fine);
    return abs(normalLocal.y).greaterThan(0.5).select(c, iron);
  })();
  return muddy(m);
}
function pitMeshes(parts, make, std) {
  const mud = o => muddy(std(o));
  make(parts.grate, grateMaterial(std, false), false);
  make(parts.rgrate, grateMaterial(std, true), false, new THREE.CylinderGeometry(0.5, 0.5, 1, 28).translate(0, 0.5, 0));
  // Granite for the mall's beds, warm sandstone for the parks'.
  make(parts.bedwall, mud({ color: 0x9c9890, roughness: 0.6 }));
  const ring = new THREE.LatheGeometry([new THREE.Vector2(0.86, 0), new THREE.Vector2(1, 0), new THREE.Vector2(1, 0.97), new THREE.Vector2(0.98, 1), new THREE.Vector2(0.88, 1), new THREE.Vector2(0.86, 0.97), new THREE.Vector2(0.86, 0)], 40);
  make(parts.ring, mud({ color: 0xc2ab86, roughness: 0.8 }), true, ring);
  const mulch = std({ color: 0x4a3828, roughness: 1 });
  mulch.colorNode = vec3(0.29, 0.21, 0.15).mul(fract(floor(positionWorld.x.div(0.05)).mul(0.71).add(floor(positionWorld.z.div(0.05)).mul(0.37)).mul(13.7)).mul(0.35).add(0.8));
  muddy(mulch);
  make(parts.mulch, mulch, false);
  make(parts.rmulch, mulch, false, new THREE.CylinderGeometry(1, 1, 1, 28).translate(0, 0.5, 0));
  make(parts.groundcover, std({ color: 0xffffff, roughness: 0.85 }), true, new THREE.IcosahedronGeometry(1, 1).translate(0, 0.5, 0));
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
  // Raised tree beds (grates are walked over).
  for (const [kind, x, y, deg, size] of F?.grates || []) {
    if (kind === 3) disc(x, y, size / 2 + 0.15);
    else if (kind === 2) { const a = deg * Math.PI / 180; rect(x, y, -Math.sin(a), Math.cos(a), size + 0.2, size + 0.2); }
  }
  return out;
}
