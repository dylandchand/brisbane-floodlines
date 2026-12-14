// CBD buildings: real OpenStreetMap footprints extruded to their heights (OSM height tag, else levels × 3.5 m,
// else a two-storey guess; tools/cbd/build.mjs records which). Towers mapped as building:part pieces are drawn
// from their parts. Everything is merged into one mesh with per-vertex colours, so ~1,300 buildings cost a
// single draw call. Drawn at true height whatever the vertical exaggeration; only the base follows the ground.
// The flow model never sees these meshes: it treats the footprint cells as solid walls.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, positionWorld, normalWorld, cameraPosition, vec2, vec3, float, fract, floor, step, smoothstep, mix, dot, abs, max, fwidth } from "three/tsl";
import { S, houseWet } from "../sim/solver.js";
import { W, rng, pickFrom } from "./layout.js";
import { uNight } from "../render/sky.js";
import { surfaceAt } from "../water/field.js";

const C = s => new THREE.Color(s);
const GLASS = ["#6f8593", "#7c8f99", "#5f7480", "#8b9aa0", "#73817f", "#9aa29c"].map(C);
const CONCRETE = ["#d6cfbf", "#c9bea8", "#ddd6c8", "#b9b09d", "#c2b193", "#cfc2a6", "#a9a49a"].map(C);
const BRICK = ["#b98a6e", "#c49a7c", "#a9785e"].map(C);
const ROOF = C("#a5a197"), ROOF_TALL = C("#8e8c86");
const SINK = 4;                                  // walls continue this far below the base, hiding slope gaps
const FLOOR = 3.5;                               // storey height for window rows, as in tools/cbd/build.mjs
const FACADE = { plain: -1, glass: 0, punched: 1, brick: 2 };

const WET = C("#d6127e");
let mesh = null, data = null, roofs = new Map(), shown = new Map();   // building index → roof vertex ranges; wet state shown
export const city = { get data() { return data; }, get mesh() { return mesh; } };
export function setCityData(d) { data = d; tiersOf = null; }

// Split a building's rings into shapes: outer rings, each with the holes that fall inside it.
function shapesOf(b, ox, oz) {
  const n = b.n || 1, toV = r => { const v = []; for (let k = 0; k < r.length; k += 2) v.push(new THREE.Vector2(r[k] - ox, -(r[k + 1] - oz))); return v; };
  const shapes = b.rings.slice(0, n).map(r => new THREE.Shape(toV(r)));
  for (const r of b.rings.slice(n)) {
    const p = new THREE.Vector2(r[0] - ox, -(r[1] - oz));
    const home = shapes.find(s => THREE.ShapeUtils.area(s.getPoints()) && pointIn(p, s.getPoints())) || shapes[0];
    home.holes.push(new THREE.Path(toV(r)));
  }
  return shapes;
}
function pointIn(p, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    if ((pts[i].y > p.y) !== (pts[j].y > p.y) && p.x < pts[i].x + (pts[j].x - pts[i].x) * (p.y - pts[i].y) / (pts[j].y - pts[i].y)) c = !c;
  return c;
}

function styleFor(b, r) {
  if (b.open) return [pickFrom(r, CONCRETE), FACADE.plain];
  if (b.h >= 45) return [pickFrom(r, GLASS), FACADE.glass];
  if (b.h < 14 && r() < 0.25) return [pickFrom(r, BRICK), FACADE.brick];
  return [pickFrom(r, CONCRETE), FACADE.punched];
}

// Facades are painted in the shader, so windows cost no geometry. Each vertex carries `facade` =
// (ground height, roof height, style). Rows follow the storey height from the ground; the ground floor is a
// shopfront; a parapet stays solid; curtain-wall towers get glass bands with mullions, the rest punched
// windows. Window detail fades to its average tone with distance, before it can shimmer.
function facadeMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const wall = attribute("color", "vec3"), fa = attribute("facade", "vec3");
  const base = fa.x, top = fa.y, style = fa.z, p = positionWorld, n = normalWorld;
  // A band from lo to hi of a repeating coordinate x = fract(X), its edges softened by at least e and by one
  // pixel (dX = fwidth of the unwrapped X; fwidth of x itself jumps at the wrap), so window edges don't stair-step
  // or crawl at middle distance.
  const band = (lo, hi, x, dX, e = 0.03) => { const w = max(dX, e); return smoothstep(float(lo).sub(w), float(lo), x).mul(smoothstep(float(hi), float(hi).add(w), x).oneMinus()); };
  // A hash of whole numbers, without sin(): sin of a large argument times 43758 turned the attributes' tiny
  // interpolation errors into per-pixel speckle in lit windows (Dave Hoskins' hash11, float-safe).
  const hash = x => { const q = fract(x.mul(0.1031)); const r = q.mul(q.add(33.33)); return fract(r.mul(r.add(r))); };
  const side = smoothstep(0.2, 0.35, abs(n.y)).oneMinus();
  const u = dot(p.xz, vec2(n.z.negate(), n.x));                       // distance along the wall
  const f = p.y.sub(base).div(FLOOR), fy = fract(f), row = floor(f);
  const isGlass = step(-0.5, style).mul(step(0.5, style).oneMinus());
  const isBrick = step(1.5, style);
  const ground = step(0, f).mul(step(1, f).oneMinus()), upper = step(1, f);
  const below = step(p.y, top.sub(1.1));                               // under the parapet
  // Curtain wall: glass from sill to the next slab, mullions every 1.6 m.
  const dF = fwidth(f), gU = u.div(1.6), gu = fract(gU), gcol = floor(gU);
  const glass = band(0.2, 0.95, fy, dF, 0.02).mul(band(0.04, 0.96, gu, fwidth(gU), 0.02));
  // Punched windows: 3.2 m bays (brick 2.6 m, taller and narrower).
  const bay = mix(float(3.2), float(2.6), isBrick), pU = u.div(bay), pu = fract(pU), pcol = floor(pU), dP = fwidth(pU);
  const punched = band(0.32, 0.84, fy, dF).mul(mix(band(0.2, 0.8, pu, dP), band(0.3, 0.7, pu, dP), isBrick));
  // Shopfronts: a tall glazed band in 4 m bays, except on brick terraces.
  const sU = u.div(4);
  const shop = band(0.06, 0.78, fy, dF).mul(band(0.05, 0.95, fract(sU), fwidth(sU))).mul(isBrick.oneMinus());
  const raw = mix(punched, glass, isGlass).mul(upper).add(shop.mul(ground));
  const dist = cameraPosition.sub(p).length();
  const fade = smoothstep(450, 1500, dist).oneMinus();
  const avg = mix(float(0.42), float(0.68), isGlass);
  const win = mix(avg, raw, fade).mul(side).mul(below).mul(step(-0.5, style)).mul(step(0, f));
  // Each pane a slightly different tone (blinds, lights, reflections).
  const id = row.mul(37).add(mix(pcol, gcol, isGlass).mul(11));
  const tone = hash(id).mul(0.45).add(0.75);
  const glassTint = wall.mul(0.42), paneDark = vec3(0.13, 0.15, 0.17);
  const pane = mix(paneDark, glassTint, isGlass).mul(tone);
  // Where floodwater stands against a wall, the wall above it is wet and darker for a band that soaks up and
  // splashes, with a faint silt line at the top. Built at the current height exaggeration (a rebuild follows it).
  const over = p.y.sub(surfaceAt(p).mul(W.vex));
  const wet = smoothstep(0.02, 0.4, over).oneMinus().mul(step(-0.6, over)).mul(side);
  const silt = smoothstep(0.3, 0.36, over).mul(smoothstep(0.36, 0.42, over).oneMinus()).mul(side);
  m.colorNode = mix(mix(wall, pane, win).mul(wet.mul(0.45).oneMinus()), vec3(0.32, 0.27, 0.19), silt.mul(0.35));
  // After dark: offices light whole floors (cleaners, late work), about one floor in eight, most of its windows,
  // plus a scatter of single windows; half the shopfronts. Glass towers mostly cool fluorescent, the rest warm.
  // Each building gets its own pattern (seeded by its base and roof heights). Far off, a faint average glow.
  // The building's seed from its base and roof heights, rounded to whole decimetres so every pixel agrees.
  const bid = floor(base.mul(10).add(0.5)).mul(13).add(floor(top.mul(10).add(0.5)).mul(7));
  const floorOn = step(0.88, hash(row.mul(3.7).add(bid)));
  const paneOn = step(mix(float(0.955), float(0.12), floorOn), hash(id.mul(1.7).add(bid).add(3.1)));
  const litOn = mix(paneOn, step(0.5, hash(id.add(bid.mul(2.3)))), ground);
  const cool = isGlass.mul(step(0.35, hash(bid.add(5.5))));
  const light = mix(vec3(1, 0.78, 0.5), vec3(0.82, 0.9, 1), cool).mul(hash(id.mul(2.9).add(bid)).mul(0.5).add(0.75));
  m.emissiveNode = light.mul(win).mul(mix(float(0.016), litOn.mul(mix(float(0.32), float(0.5), ground)), fade)).mul(uNight);   // linear light: 0.1 already reads clearly
  m.roughnessNode = mix(float(0.82), float(0.18), win);
  m.metalnessNode = mix(float(0.04), mix(float(0.2), float(0.55), isGlass), win);
  return m;
}

// Roof clutter on flat roofs: on towers (24 m and up) a plant room near the middle and a lift overrun; on
// most roofs over 8 m a scatter of air-conditioning units; now and then a water tank on mid-rise roofs. Every
// piece must fit inside the footprint. Returns [{ g, top, tone, col }] (col: own colour, else the roof's).
const UNIT = C("#d9d7d0"), TANK = C("#b9b6ad");
function roofKit(b, ox, oz, top, r) {
  if (b.open || b.h < 8) return [];
  const ring = b.rings[0];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cx = 0, cy = 0, a = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const x0 = ring[j], y0 = ring[j + 1], x1 = ring[i], y1 = ring[i + 1], cr = x0 * y1 - x1 * y0;
    a += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
    minX = Math.min(minX, x1); maxX = Math.max(maxX, x1); minY = Math.min(minY, y1); maxY = Math.max(maxY, y1);
  }
  if (Math.abs(a) < 120) return [];
  cx /= 3 * a; cy /= 3 * a;
  const pts = []; for (let i = 0; i < ring.length; i += 2) pts.push(new THREE.Vector2(ring[i], ring[i + 1]));
  const fits = (x, y, w, d) => [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]].every(([sx, sy]) => pointIn(new THREE.Vector2(x + sx * (w / 2 + 0.6), y + sy * (d / 2 + 0.6)), pts));
  const out = [], boxes = [];
  const clash = (x, y, w, d) => boxes.some(([bx, by, bw, bd]) => Math.abs(bx - x) < (bw + w) / 2 + 0.5 && Math.abs(by - y) < (bd + d) / 2 + 0.5);
  const box = (x, y, w, d, hh, tone, col) => {
    const g = new THREE.BoxGeometry(w, hh, d).toNonIndexed();
    g.translate(x - ox, top + hh / 2, y - oz);
    boxes.push([x, y, w, d]);
    out.push({ g, top: top + hh, tone, col });
  };
  if (b.h >= 24 && r() < 0.8) {
    const s = 0.16 + r() * 0.12;
    let w = Math.min(12, Math.max(3, s * (maxX - minX))), d = Math.min(12, Math.max(3, s * (maxY - minY)));
    if (!fits(cx, cy, w, d)) { w /= 2; d /= 2; }
    if (fits(cx, cy, w, d)) {
      box(cx, cy, w, d, 2 + r() * 2, 0.86);
      // Lift overrun: a taller, narrower block beside it.
      const lx = cx + (w / 2 + 2.2) * (r() < 0.5 ? -1 : 1), lw = 3 + r() * 1.5, ld = 3 + r() * 2;
      if (fits(lx, cy, lw, ld) && !clash(lx, cy, lw, ld)) box(lx, cy, lw, ld, 3.5 + r() * 2, 0.8);
    }
  }
  // Air-conditioning units: a few tries at random spots.
  const n = Math.min(8, Math.floor(Math.abs(a) / 2 / 150)) + (r() < 0.5 ? 1 : 0);
  for (let k = 0, made = 0; k < n * 3 && made < n; k++) {
    const x = minX + r() * (maxX - minX), y = minY + r() * (maxY - minY), w = 1.2 + r() * 1.6, d = 1 + r() * 1.2;
    if (!fits(x, y, w, d) || clash(x, y, w, d)) continue;
    box(x, y, w, d, 0.9 + r() * 0.6, 1, UNIT); made++;
  }
  if (b.h < 30 && r() < 0.12) {
    const x = minX + r() * (maxX - minX), y = minY + r() * (maxY - minY), rad = 1.4 + r() * 0.8;
    if (fits(x, y, rad * 2, rad * 2) && !clash(x, y, rad * 2, rad * 2)) {
      const g = new THREE.CylinderGeometry(rad, rad, 2.6, 12).toNonIndexed();
      g.translate(x - ox, top + 1.3, y - oz);
      out.push({ g, top: top + 2.6, tone: 1, col: TANK });
    }
  }
  return out;
}

// Roof colour: from the aerial photo survey where it could read one (median inside the footprint), else the
// default greys. Photo colours carry the day's light and haze, so they are lifted a little and pulled a third
// of the way toward the default, which keeps red tiles red and pale membranes pale without looking pasted on.
function roofColour(k, b) {
  const base = b.h >= 45 ? ROOF_TALL : ROOF, hex = data.survey?.roofs?.[b.of ?? k];   // a tower tier takes its outline's
  if (!hex) return base;
  // Pale roofs pick up the sky in the photo; take the blue cast out of anything cool-hued.
  const c = new THREE.Color(hex), hsl = c.getHSL({});
  if (hsl.h > 0.45 && hsl.h < 0.75) c.setHSL(hsl.h, Math.min(hsl.s, 0.06), hsl.l);
  return c.offsetHSL(0, 0.04, 0.05).lerp(base, 0.33);
}

export function buildCity(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (S.scene !== "cbd" || !data) return;
  const ox = data.meta.width / 2, oz = data.meta.height / 2, parts = [];
  roofs = new Map(); shown = new Map();
  let offset = 0;
  data.buildings.forEach((b, k) => {
    if (b.hidden) return;
    const r = rng(7001 + k * 131), [wall, style] = styleFor(b, r), roof = roofColour(k, b);
    const bottom = b.open ? Math.max(b.mh || 0, b.h - 0.6) : b.mh || 0, grounded = bottom === 0;
    const depth = b.h - bottom + (grounded ? SINK : 0);
    if (depth <= 0.2) return;
    let g;
    try { g = new THREE.ExtrudeGeometry(shapesOf(b, ox, oz), { depth, bevelEnabled: false, curveSegments: 1 }); }
    catch { return; }                               // a degenerate footprint: skip it rather than stop the build
    g.rotateX(-Math.PI / 2);
    g.translate(0, b.base * W.vex + bottom - (grounded ? SINK : 0), 0);
    // Colour: caps (group 0) as roof, sides (group 1) as wall.
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (const grp of g.groups) {
      const c = grp.materialIndex === 0 ? roof : wall;
      for (let v = grp.start; v < grp.start + grp.count; v++) { col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b; }
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const ground = b.base * W.vex, top = ground + b.h;
    g.setAttribute("facade", facadeAttr(n, ground, top, style));
    const cap = g.groups.find(grp => grp.materialIndex === 0);
    if (cap) roofs.set(k, { start: offset + cap.start, count: cap.count, col: roof });
    offset += n;
    g.clearGroups();
    delete g.attributes.uv;
    parts.push(g);
    for (const plant of roofKit(b, ox, oz, top, r)) {
      const pg = plant.g, pn = pg.attributes.position.count, pc = new Float32Array(pn * 3), c = (plant.col || roof).clone().multiplyScalar(plant.tone);
      for (let v = 0; v < pn; v++) { pc[v * 3] = c.r; pc[v * 3 + 1] = c.g; pc[v * 3 + 2] = c.b; }
      pg.setAttribute("color", new THREE.BufferAttribute(pc, 3));
      pg.setAttribute("facade", facadeAttr(pn, ground, plant.top, FACADE.plain));
      pg.clearGroups(); delete pg.attributes.uv;
      parts.push(pg); offset += pn;
    }
  });
  indexWalls(ox, oz);
  if (!parts.length) return;
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  mesh = new THREE.Mesh(merged, facadeMaterial());
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  linkParts();
}

// Walls for walk mode: every footprint edge that reaches the ground, in 10 m buckets.
const BUCKET = 10;
let walls = null;
function indexWalls(ox, oz) {
  walls = { ox, oz, map: new Map(), rings: [] };
  data.buildings.forEach(b => {
    if (b.open || (b.mh || 0) > 2) return;                 // canopies and raised parts don't block a walker
    for (const r of b.rings.slice(0, b.n || 1)) {
      const id = walls.rings.length, ring = [];
      for (let k = 0; k < r.length; k += 2) ring.push(r[k] - ox, r[k + 1] - oz);
      walls.rings.push(ring);
      for (let k = 0; k < ring.length; k += 2) {
        const m = (k + 2) % ring.length, x0 = ring[k], z0 = ring[k + 1], x1 = ring[m], z1 = ring[m + 1];
        for (let i = Math.floor(Math.min(x0, x1) / BUCKET); i <= Math.floor(Math.max(x0, x1) / BUCKET); i++)
          for (let j = Math.floor(Math.min(z0, z1) / BUCKET); j <= Math.floor(Math.max(z0, z1) / BUCKET); j++) {
            const key = i * 100003 + j;
            if (!walls.map.has(key)) walls.map.set(key, []);
            walls.map.get(key).push(x0, z0, x1, z1, id);
          }
      }
    }
  });
}

// Push a walker (p.x, p.z, radius r, in world metres) out of any building it overlaps.
export function pushOut(p, r) {
  if (!walls || S.scene !== "cbd") return;
  const i0 = Math.floor(p.x / BUCKET), j0 = Math.floor(p.z / BUCKET), near = new Set();
  let segs = [];
  for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
    const s = walls.map.get(i * 100003 + j);
    if (s) segs = segs.concat(s);
  }
  if (!segs.length) return;
  const closest = () => {
    let best = null, bd = Infinity;
    for (let k = 0; k < segs.length; k += 5) {
      const x0 = segs[k], z0 = segs[k + 1], dx = segs[k + 2] - x0, dz = segs[k + 3] - z0;
      const t = Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.z - z0) * dz) / (dx * dx + dz * dz || 1)));
      const cx = x0 + dx * t, cz = z0 + dz * t, d = Math.hypot(p.x - cx, p.z - cz);
      near.add(segs[k + 4]);
      if (d < bd) { bd = d; best = [cx, cz, d]; }
    }
    return best;
  };
  let c = closest();
  // Inside a footprint (placed there, or stepped through a corner): jump out across the nearest wall.
  const inside = [...near].some(id => {
    const g = walls.rings[id]; let a = false;
    for (let k = 0, m = g.length - 2; k < g.length; m = k, k += 2)
      if ((g[k + 1] > p.z) !== (g[m + 1] > p.z) && p.x < g[k] + (g[m] - g[k]) * (p.z - g[k + 1]) / (g[m + 1] - g[k + 1])) a = !a;
    return a;
  });
  if (inside) { const ux = (c[0] - p.x) / (c[2] || 1), uz = (c[1] - p.z) / (c[2] || 1); p.x = c[0] + ux * r * 1.05; p.z = c[1] + uz * r * 1.05; return; }
  for (let pass = 0; pass < 2 && c && c[2] < r; pass++) {
    const ux = (p.x - c[0]) / (c[2] || 1), uz = (p.z - c[1]) / (c[2] || 1);
    p.x = c[0] + ux * r; p.z = c[1] + uz * r;
    c = closest();
  }
}

function facadeAttr(n, ground, top, style) {
  const a = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) { a[v * 3] = ground; a[v * 3 + 1] = top; a[v * 3 + 2] = style; }
  return new THREE.BufferAttribute(a, 3);
}

// A wet-count building whose outline is drawn by its parts lights up those parts' roofs; one drawn with its parts
// standing on it (withParts) lights its own roof and theirs; one split into tiers from the LiDAR
// (tools/cbd/roofs.mjs: parts with `of`, its index) lights its own roof and its tiers'.
let drawnFor = new Map();
function linkParts() {
  drawnFor = new Map();
  const parts = [], tiers = new Map();
  data.buildings.forEach((b, k) => {
    if (!b.part || !roofs.has(k)) return;
    if (b.of == null) parts.push(k);
    else { if (!tiers.has(b.of)) tiers.set(b.of, []); tiers.get(b.of).push(k); }
  });
  data.buildings.forEach((b, k) => {
    if (!b.hidden && !b.withParts) { if (roofs.has(k)) drawnFor.set(k, [k, ...(tiers.get(k) || [])]); return; }
    const outer = b.rings.slice(0, b.n || 1).map(r => { const v = []; for (let i = 0; i < r.length; i += 2) v.push(new THREE.Vector2(r[i], r[i + 1])); return v; });
    const inside = parts.filter(p => { const r = data.buildings[p].rings[0], pt = new THREE.Vector2(r[0], r[1]); return outer.some(o => pointIn(pt, o)); });
    drawnFor.set(k, b.hidden ? inside : [...(roofs.has(k) ? [k] : []), ...inside]);
  });
}

// The drawn roof of building k (m above its base) at local metres (x east, y south): its highest tier there.
let tiersOf = null;
export function topAt(k, x, y) {
  const bs = data.buildings, b = bs[k];
  if (!tiersOf) { tiersOf = new Map(); bs.forEach((t, i) => { if (t.of != null) { if (!tiersOf.has(t.of)) tiersOf.set(t.of, []); tiersOf.get(t.of).push(i); } }); }
  let h = b.h;
  for (const i of tiersOf.get(k) || []) {
    const t = bs[i];
    if (t.h > h && t.rings.slice(0, t.n || 1).some(r => inFlat(x, y, r))) h = t.h;
  }
  return h;
}
function inFlat(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1])) c = !c;
  return c;
}

// Roofs of buildings with water at the door turn magenta (a map annotation; walk mode turns it off).
export function paintCity(on) {
  if (!mesh) return;
  const col = mesh.geometry.attributes.color, a = col.array;
  let changed = false;
  for (const hs of S.houses) {
    const wet = on && houseWet(hs);
    if ((shown.get(hs.b) || false) === wet) continue;
    shown.set(hs.b, wet);
    for (const d of drawnFor.get(hs.b) || []) {
      const r = roofs.get(d), c = wet ? WET : r.col;
      for (let v = r.start; v < r.start + r.count; v++) { a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
    }
    changed = true;
  }
  if (changed) col.needsUpdate = true;
}
