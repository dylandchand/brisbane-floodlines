// South Bank's riverside parklands, drawn by hand in code (as landmarks.js does for the CBD's landmarks): the Grand
// Arbour, Streets Beach, the Wheel of Brisbane, the Nepalese Peace Pagoda, the Piazza's tensile roof, the Clem Jones
// Promenade's river wall, and the rainforest walk's planting. Drawing only: the flow model never sees any of it (the
// pagoda and the Piazza stay walls in the model on their OSM outlines, as before).
//
// Where things stand and their shapes, from data (tools/cbd/southbank.mjs writes public/data/cbd/southbank.json):
//   - the Arbour follows OSM's "Grand Arbour" line (1 km, from the Wheel to the Goodwill Bridge end);
//   - the river wall is where the 2019 LiDAR DEM drops to the water beside OSM's Clem Jones Promenade;
//   - Streets Beach's water is traced from the 2022 photo (OSM doesn't map the lagoon), its sand is OSM's beach
//     areas; the ponds and the rainforest walk's woods are OSM's;
//   - the Wheel's hub, the plane it turns in (58.5° from east toward south) and its top (57.6 m AHD) are read off
//     the 2019 point cloud (written in below); the Pagoda's three roofs (5, 8 and 10 m over its ground) likewise;
//   - the Piazza stands on its OSM outline; its fabric's edge (about 11 m up), crown (about 18 m) and four masts
//     (to about 26 m) are read off the point cloud.
// Published (Wikipedia, South Bank Parklands, Wheel of Brisbane, Nepalese Peace Pagoda): the Arbour's 443 curling
// steel columns under bougainvillea that flowers all year; the lagoon's 2,000 m² of concrete in 2,000 m³ of sand; the
// Wheel's 60 m and 42 air-conditioned capsules, about four turns in a 12-minute ride; the Pagoda's three levels in
// carved Nepalese timber, two side pavilions; the Piazza an open-air amphitheatre for 2,158.
// A guess: the columns' curl, height (to 6.2 m) and steel
// colour, the walk's 4.4 m width, the bougainvillea's spread and its share of flowers; the lagoon's colours and
// coping; the Wheel's rim, spokes, A-frame legs and capsule shape and colours; the Pagoda's plinth, storey heights
// between the measured roofs, roof colour and gilded finial; the Piazza's stage (on its west side) and seating
// tiers; the balustrade, lamps (every 24 m) and benches along the promenade; the rainforest's shrubs and tree ferns.
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { lampOn } from "./nightlight.js";
import { Fn, attribute, varying, distance, positionLocal, vertexColor, positionWorld, normalWorld, vec3, float, sin, cos, normalize, transformNormalToView, mx_noise_float, time, mix, smoothstep, color, texture, uniform, vec2 } from "three/tsl";
import { S } from "../sim/solver.js";
import { W, groundAt, rng } from "./layout.js";
import { standAt, kerbAt } from "./kerb.js";
import { uNight } from "../render/sky.js";
import { beforeRender, quality, MIRROR_SKIP } from "../render/engine.js";
import { LANDMARKS } from "./landmarks.js";
import { addRoof, city, plainRoof } from "./city.js";
import { hideBeyond, forgetFar, onFar, SMALL } from "./farview.js";
import { blocks } from "./facadeparts.js";
import { noise2 } from "../water/noise.js";
import { buildArbour } from "./arbour.js";
import { uEye, shrubMesh } from "./leaves.js";
import { releaseLater } from "../render/release.js";
// Small parts (the columns, ferns) are hidden from afar, where they would be a pixel or two (farview.js).
const thin = m => { m.userData.far = "southbank"; hideBeyond(m, SMALL); };
// The rainforest walk's planting close to (computers): blocks of 40 m, each drawn with leaves within LEAFY of its edge and as
// plain lumps and strips beyond.
const LEAFY = 75, understorey = [];                       // { near: [meshes], far: [meshes], box: [x0, z0, x1, z1] }
onFar((p, all) => {
  for (const b of understorey) {
    const [x0, z0, x1, z1] = b.box, d = Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(z0 - p.z, 0, p.z - z1), Math.max(0, p.y - 40));
    for (const m of b.near) m.visible = all || d < LEAFY;
    for (const m of b.far) m.visible = all || d >= LEAFY;
  }
});

let data = null, meta = null, group = null, spin = null, cabins = null;
export let southbankLamps = [];                       // [x, headY, z, groundY, strength] for the night light map
const OUTLINES = { pagoda: "Nepalese Pagoda", piazza: "South Bank Piazza" };
let mine = {};                                         // buildings.json indices drawn here: { pagoda, piazza, pavilions }

// The Wheel (2019 point cloud): hub at local (494.7, 1391.8), turning in the vertical plane along 58.5° (x east,
// y south), its top at 57.6 m AHD with the topmost capsule. Capsules ride 25.0 m out, the rim 23.6 m.
const WHEEL = { x: 494.7, y: 1391.8, deg: 58.5, top: 57.6, R: 23.6, Rc: 25.0, n: 42, period: 180 };
// The Piazza's masts (point cloud peaks, local), its stage side (a guess).
const MASTS = [[529, 1574], [561, 1558], [581, 1586], [549, 1606]];

export function setSouthBankData(d) {
  data = d?.southbank || null; meta = d?.meta || null; mine = {};
  const bs = d?.buildings;
  if (!data || !bs) return;
  const find = name => bs.findIndex(b => b.name === name && !b.part);
  mine.pagoda = find(OUTLINES.pagoda); mine.piazza = find(OUTLINES.piazza);
  // The pagoda's two side pavilions: the small outlines beside it (OSM gives them no name).
  mine.pavilions = [];
  if (mine.pagoda >= 0) {
    const [px, py] = centre(bs[mine.pagoda].rings[0]);
    bs.forEach((b, k) => { if (!b.name && !b.part && b.h <= 8) { const [x, y] = centre(b.rings[0]); if (Math.hypot(x - px, y - py) < 12 && area(b.rings[0]) < 30) mine.pavilions.push(k); } });
  }
  for (const k of [mine.pagoda, mine.piazza, ...mine.pavilions]) if (k >= 0) LANDMARKS.add(k);
}

// ---- small geometry helpers (local metres in, world out) ----
const centre = r => { let x = 0, y = 0; const m = r.length / 2; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; } return [x / m, y / m]; };
const area = r => { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += (r[j] - r[i]) * (r[j + 1] + r[i + 1]); return Math.abs(a / 2); };
const inRing = (x, y, r) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1])) c = !c; return c; };
// How far (x, y) is from a line (flat [x, y, …]): compared as squares, one root at the end.
const lineDist = (x, y, l) => {
  let d = Infinity;
  for (let i = 0; i + 3 < l.length; i += 2) {
    const ax = l[i], ay = l[i + 1], dx = l[i + 2] - ax, dy = l[i + 3] - ay, L = dx * dx + dy * dy || 1e-9, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)), ex = x - ax - dx * t, ey = y - ay - dy * t, q = ex * ex + ey * ey;
    if (q < d) d = q;
  }
  return Math.sqrt(d);
};
// A polyline (flat [x, y, …]) resampled every `step` m: [[x, y, tx, ty, s], …].
function along(l, step) {
  const out = []; let s = 0, carry = 0;
  for (let i = 0; i + 3 < l.length; i += 2) {
    const ax = l[i], ay = l[i + 1], bx = l[i + 2], by = l[i + 3], L = Math.hypot(bx - ax, by - ay);
    if (L < 1e-6) continue;
    const tx = (bx - ax) / L, ty = (by - ay) / L;
    for (let u = carry; u < L; u += step) out.push([ax + tx * u, ay + ty * u, tx, ty, s + u]);
    carry = (Math.ceil((L - carry) / step) * step + carry) - L; s += L;
  }
  return out;
}

// ---- materials ----
let mats = null;
function materials() {
  if (mats) return mats;
  const glow = attribute("glow", "float");
  // Everything solid: vertex colours; `glow` lights a part after dark (lamps, the wheel's rim, the Piazza's fabric).
  // Both carry roofs that turn pink with water at the door (addRoof): the mark is a colour less 2, which only
  // plainRoof takes back; read as it was, those roofs drew black.
  const paint = () => plainRoof(attribute("color", "vec3")).toVar(), ps = paint(), pf = paint();
  const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0.05 });
  solid.colorNode = ps;
  solid.emissiveNode = ps.mul(glow).mul(uNight.mul(1.6)).mul(mix(float(1), lampOn(positionWorld), smoothstep(1.1, 1.15, glow)));   // (1.2: the promenade lamps, which the flood can put out)
  const fabric = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, side: THREE.DoubleSide });
  fabric.colorNode = pf;
  fabric.emissiveNode = pf.mul(glow).mul(uNight.mul(0.5));
  const steel = new THREE.MeshStandardNodeMaterial({ color: 0x5d6461, roughness: 0.55, metalness: 0.45 });
  // Leaves (bougainvillea, rainforest): vertex colour × instance colour, a little rougher.
  const leaf = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide });
  // Foliage: mottled light and dark patches a hand to a metre across, the surface broken up in the normal.
  { const q = positionWorld, m_ = mx_noise_float(q.mul(1.7)).mul(0.22).add(mx_noise_float(q.mul(7.9)).mul(0.16)).add(1);
    leaf.colorNode = vertexColor().mul(m_);
    leaf.normalNode = transformNormalToView(normalize(normalWorld.add(vec3(mx_noise_float(q.mul(6.1)), mx_noise_float(q.mul(6.1).add(13.3)), mx_noise_float(q.mul(6.1).add(27.9))).mul(0.6)))); }
  // Flat things on the ground (sand, the walk's concrete): a fine grain, lifted off the ground mesh.
  const grain = mx_noise_float(positionWorld.xz.mul(4.1)).mul(0.07).add(mx_noise_float(positionWorld.xz.mul(0.6)).mul(0.05)).add(1);
  const flat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  flat.colorNode = vertexColor().mul(grain);
  // Pool water: its colour from the vertices (pale shallows to deep turquoise), a slow ripple in the normal.
  const p = positionWorld.xz, t = time.mul(0.9);
  const dx = sin(p.x.mul(2.3).add(t.mul(1.7))).add(sin(p.x.add(p.y).mul(1.3).sub(t))).mul(0.035);
  const dz = cos(p.y.mul(2.1).sub(t.mul(1.3))).add(cos(p.x.sub(p.y).mul(1.1).add(t.mul(0.8)))).mul(0.035);
  // Its colour from a small texture of the distance to the edge (R, as a share of the way to the deep middle) and
  // whether it's a pond (G), read per pixel: per-vertex colours showed the triangulation's slivers as facets.
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.magFilter = blank.minFilter = THREE.LinearFilter; blank.needsUpdate = true;
  const poolBox = uniform(new THREE.Vector4(0, 0, 1, 1));
  const poolMap = texture(blank, positionWorld.xz.sub(poolBox.xy).div(poolBox.zw));
  const k_ = poolMap.r, k2 = k_.mul(k_).mul(float(3).sub(k_.mul(2)));
  const lag = mix(color(new THREE.Color("#a2d9d1")), color(new THREE.Color("#3a97a8")), k2), pond = mix(color(new THREE.Color("#5c8a77")), color(new THREE.Color("#3f6a5f")), k2);
  const poolCol = mix(lag, pond, poolMap.g).toVar();
  const water = new THREE.MeshStandardNodeMaterial({ roughness: 0.06, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
  water.colorNode = poolCol;
  water.normalNode = transformNormalToView(normalize(vec3(dx, float(1), dz)));
  water.emissiveNode = poolCol.mul(0.08).mul(float(1).sub(uNight.mul(0.6)));
  water.userData.pool = { map: poolMap, box: poolBox };
  // Bougainvillea: leaves and magenta bracts in patches a few centimetres to half a metre across, more of them on
  // top and on the sunny outer faces, the surface broken up in the normal so a clump reads as foliage, not a ball.
  const pw = positionWorld, nb = vec3(mx_noise_float(pw.mul(5.3)), mx_noise_float(pw.mul(5.3).add(17.1)), mx_noise_float(pw.mul(5.3).add(31.7)));
  const fl = mx_noise_float(pw.mul(2.6)).add(mx_noise_float(pw.mul(9.3)).mul(0.6)).add(mx_noise_float(pw.mul(23)).mul(0.35)).add(normalWorld.y.mul(0.35));
  const bract = mix(color(new THREE.Color("#a51e63")), color(new THREE.Color("#c93a86")), mx_noise_float(pw.mul(3.3)).mul(0.5).add(0.5));
  const green = mix(color(new THREE.Color("#2f5223")), color(new THREE.Color("#4c7335")), mx_noise_float(pw.mul(4.4).add(9)).mul(0.5).add(0.5));
  const bloom = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  // Near a viewer on a computer, sprays of leaves stand over these (arbour.js): there a clump is only the dark heart of them.
  if (quality === "low") bloom.colorNode = mix(green, bract, smoothstep(-0.02, 0.14, fl));
  else {
    const mid = attribute("mid", "vec3"), far = varying(smoothstep(34, 58, distance(uEye, mid)));
    bloom.positionNode = Fn(() => mid.add(positionLocal.sub(mid).mul(mix(float(0.16), float(1), far))))();
    bloom.colorNode = mix(green.mul(0.4), mix(green, bract, smoothstep(-0.02, 0.14, fl)), far);
  }
  bloom.normalNode = transformNormalToView(normalize(normalWorld.add(nb.mul(0.7))));
  return (mats = { solid, fabric, steel, leaf, flat, water, bloom });
}

// ---- a builder of non-indexed pieces with colour and glow ----
function pieces() {
  const list = [];
  const push = (g, col, glow = 0) => {
    g = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count, c = new Float32Array(n * 3), e = new Float32Array(n).fill(glow), cc = new THREE.Color(col);
    for (let v = 0; v < n; v++) c.set([cc.r, cc.g, cc.b], v * 3);
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    g.setAttribute("glow", new THREE.BufferAttribute(e, 1));
    list.push(g);
    return g;
  };
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  return {
    list, push,
    // A round bar from a to b (world Vector3s).
    rod(a, b, r, col, sides = 6, glow = 0, r1 = r) {
      const d = new THREE.Vector3().subVectors(b, a), L = d.length();
      if (L < 1e-4) return;
      const g = new THREE.CylinderGeometry(r1, r, L, sides, 1, false);
      q.setFromUnitVectors(up, d.normalize());
      g.applyQuaternion(q); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      push(g, col, glow);
    },
    // A box centred at (x, y, z), turned `yaw` (radians, about y), size L × H × D.
    box(x, y, z, yaw, L, H, D, col, glow = 0) {
      const g = new THREE.BoxGeometry(L, H, D); g.rotateY(yaw); g.translate(x, y, z); push(g, col, glow);
    },
    // A square frustum (a roof or a plinth) at (x, z) turned `yaw`: half-widths a at y0, b at y1.
    frustum(x, z, yaw, a, y0, b, y1, col, glow = 0) {
      const g = new THREE.CylinderGeometry(b * Math.SQRT2, a * Math.SQRT2, y1 - y0, 4, 1, false, Math.PI / 4);
      g.rotateY(yaw); g.translate(x, (y0 + y1) / 2, z);
      push(g.toNonIndexed(), col, glow);
      const p = list[list.length - 1]; p.computeVertexNormals();     // flat faces
    },
  };
}

// ---- the build ----
export function buildSouthBank(scene) {
  if (group) { scene.remove(group); group.traverse(o => { if (o.geometry) o.geometry.dispose(); }); group = null; }
  forgetFar(o => o.userData.far === "southbank");
  spin = null; cabins = null; southbankLamps = [];
  if (S.scene !== "cbd" || !data || !meta) return;
  const M = materials(), ox = meta.width / 2, oz = meta.height / 2, bs = city.data?.buildings;
  const low = quality === "low";
  const wx = x => x - ox, wz = y => y - oz;
  const gy = (x, y) => standAt(x - ox, y - oz);          // world height of the ground at local (x, y)
  const V = (x, y, h, base) => new THREE.Vector3(x - ox, (base ?? gy(x, y)) + h, y - oz);
  const R = mulberry(9241);
  group = new THREE.Group(); group.name = "southbank";
  const P = pieces(), roofsFrom = {};                    // solid pieces; roof runs for the wet paint
  // Buildings by 50 m square, so the many edge searches below don't test every outline on the tile.
  const grid = new Map(), cellOf = (x, y) => Math.floor(x / 50) + "," + Math.floor(y / 50);
  const inBuilding = (x, y) => {
    if (!grid.size) (bs || []).forEach((b, k) => {
      if (b.part || mine.all?.has(k) || !b.bb) return;
      for (let i = Math.floor(b.bb[0] / 50); i <= Math.floor(b.bb[2] / 50); i++) for (let j = Math.floor(b.bb[1] / 50); j <= Math.floor(b.bb[3] / 50); j++) {
        const c = i + "," + j; if (!grid.has(c)) grid.set(c, []); grid.get(c).push(b);
      }
    });
    return (grid.get(cellOf(x, y)) || []).some(b => x > b.bb[0] && x < b.bb[2] && y > b.bb[1] && y < b.bb[3] && inRing(x, y, b.rings[0]));
  };
  const onRoad = (x, y) => { const k = kerbAt(x - ox, y - oz); return k != null && k < 0.3; };
  mine.all = new Set([mine.pagoda, mine.piazza, ...(mine.pavilions || [])]);
  for (const b of bs || []) if (!b.bb) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const r = b.rings[0]; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); } b.bb = [x0, y0, x1, y1]; }

  // ======== The Grand Arbour ========
  // 443 curling columns over 1 km: one every 2.26 m, alternating sides of a 4.4 m walk, each rising 4.3 m and curling
  // over the walk to about 6.2 m, under a roof of bougainvillea. The walk's concrete is drawn under it.
  const HALF = 2.2, posts = [[], []], clumps = [[], [], []];
  for (const line of data.arbour) {
    const pts = along(line, 2.26);
    pts.forEach(([x, y, tx, ty], k) => {
      const side = k % 2 ? 1 : -1, nx = -ty * side, ny = tx * side;          // toward the post's side
      const fx = x + nx * HALF, fy = y + ny * HALF;
      if (inBuilding(fx, fy) || onRoad(fx, fy)) return;
      posts[k % 2].push([wx(fx), gy(fx, fy), wz(fy), yawFor(-nx, -ny)]);   // the crook curls back over the walk
    });
    // bougainvillea: a roof of flat, overlapping clumps over the crooks (one every 0.9 m, two abreast now and then),
    // thin in places, and falls of it down the sides between the columns
    for (const [x, y, tx, ty] of along(line, low ? 1.5 : 0.9)) {
      if (R() < 0.06) continue;                                              // gaps where it's thin
      const n = R() < 0.75 ? 2 : 1;
      for (let c = 0; c < n; c++) {
        const off = (R() - 0.5) * (n > 1 ? 3.8 : 2.0), h = 5.7 + R() * 0.6, px = x - ty * off, py = y + tx * off;
        if (inBuilding(px, py)) continue;
        clumps[(R() * 3) | 0].push([wx(px), gy(x, y) + h, wz(py), 1.5 + R() * 0.8, 0.3 + R() * 0.14, R() * 6.28]);
      }
      if (R() < 0.3) {                                                       // a fall of it down a side
        const side = R() < 0.5 ? -1 : 1, px = x - ty * side * (HALF + 0.2), py = y + tx * side * (HALF + 0.2);
        if (!inBuilding(px, py)) clumps[(R() * 3) | 0].push([wx(px), gy(x, y) + 3.9 + R() * 1.3, wz(py), 0.7 + R() * 0.4, 1.4 + R() * 0.6, R() * 6.28]);
      }
    }
  }
  // Two column shapes, curling to either side: a tube up the post, over in a crook, ending turned down.
  const crook = side => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 0], [0, 3.2], [0.05, 4.3], [0.45, 5.4], [1.25, 6.05], [2.15, 6.2], [2.85, 5.85], [3.05, 5.3], [2.8, 4.95]].map(([v, h]) => new THREE.Vector3(v * side, h, 0))), 20, 0.085, 5, false);
  // Instanced columns: local x is across the walk (toward the far side for side +1), rotated to the walk.
  for (const [k, list] of posts.entries()) {
    if (!list.length) continue;
    const g = crook(1), m = new THREE.InstancedMesh(g, M.steel, list.length), o = new THREE.Object3D();
    list.forEach(([x, y, z, yaw], i) => { o.position.set(x, y, z); o.rotation.set(0, yaw, 0); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
    m.castShadow = true; m.receiveShadow = true; m.name = "arbour-columns-" + k; thin(m);
    group.add(m);
  }
  // Bougainvillea clumps: three lumpy shapes, coloured in the shader (materials().bloom).
  clumps.forEach((list, v) => {
    if (!list.length) return;
    const g = lumpy(1, 1, 91 + v * 17, 0.32);
    const m = new THREE.InstancedMesh(g, M.bloom, list.length), o = new THREE.Object3D();
    list.forEach(([x, y, z, s, sy, a], i) => { o.position.set(x, y, z); o.rotation.set(0, a, 0); o.scale.set(s, s * sy, s); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
    if (!low) g.setAttribute("mid", new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(c => c.slice(0, 3))), 3));
    m.castShadow = true; m.receiveShadow = true; m.name = "arbour-bougainvillea-" + v;
    group.add(m);
  });
  if (!low) buildArbour(group, clumps.flat());

  // ======== Flat things on the ground: the Arbour's walk, Streets Beach's sand ========
  const F = [];
  // A ground vertex: its height from the ground (+ lift), its normal from the ground's slope over a metre.
  const groundPut = (pos, nor, x, y, lift) => {
    const h = gy(x, y), hx = gy(x + 0.5, y) - gy(x - 0.5, y), hy = gy(x, y + 0.5) - gy(x, y - 0.5);
    const n = new THREE.Vector3(-hx, 1, -hy).normalize();
    pos.push(wx(x), h + lift, wz(y)); nor.push(n.x, n.y, n.z);
  };
  const flatGeom = (pos, nor, col) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    const nv = pos.length / 3, c = new Float32Array(nv * 3), cc = new THREE.Color(col); for (let i = 0; i < nv; i++) c.set([cc.r, cc.g, cc.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    F.push(faceUpKeep(g));
  };
  // The Arbour's walk: one ribbon along the line, a sample every metre, its sides offset along the line's smoothed
  // normal (so bends don't open or fold), draped on the ground in four strips across. Where a building or a road
  // comes within the walk's half width, that side stops at it (found to 5 cm along the normal), so the walk runs up
  // to the wall instead of losing whole pieces; where the line itself enters one, the walk ends square across, the
  // end found to 2 cm. The line's own ends are square too.
  for (const line of data.arbour) ribbon(line, HALF, 0.03, "#c9c3b6");
  function ribbon(line, half, lift, col) {
    const blocked = (x, y) => inBuilding(x, y) || onRoad(x, y);
    const pts = along(line, 1).map(([x, y]) => [x, y]);
    const n_ = line.length;
    const last = [line[n_ - 2], line[n_ - 1]], tail = pts[pts.length - 1];
    if (!tail || Math.hypot(last[0] - tail[0], last[1] - tail[1]) > 0.3) pts.push(last); else pts[pts.length - 1] = last;
    if (pts.length < 2) return;
    // smoothed tangents: central differences, one-sided at the ends
    const tan = pts.map((p, k) => {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    });
    // how far each side reaches before a building or road: the full half width when its far edge and middle are
    // clear (walls here are straight), else marched out from the line in 5 cm steps
    const reach = (x, y, nx, ny) => {
      if (!blocked(x + nx * half, y + ny * half) && !blocked(x + nx * half / 2, y + ny * half / 2)) return half;
      let r = 0; while (r + 0.05 <= half && !blocked(x + nx * (r + 0.05), y + ny * (r + 0.05))) r += 0.05;
      return r;
    };
    const sample = ([x, y], [tx, ty]) => { const nx = -ty, ny = tx; return { x, y, nx, ny, hp: reach(x, y, nx, ny), hm: reach(x, y, -nx, -ny) }; };
    // runs of samples whose middle is clear, each closed by an end found between the last clear sample and the next
    const runs = []; let run = null;
    for (let k = 0; k < pts.length; k++) {
      const clear = !blocked(pts[k][0], pts[k][1]);
      if (clear) {
        if (!run) {
          run = [];
          if (k > 0) { const e = edge(pts[k - 1], pts[k]); run.push(sample(e, tan[k])); }
        }
        run.push(sample(pts[k], tan[k]));
      } else if (run) { const e = edge(pts[k], pts[k - 1]); run.push(sample(e, tan[k - 1])); runs.push(run); run = null; }
    }
    if (run) runs.push(run);
    // the clear end between a blocked point a and a clear point b, to 2 cm
    function edge(a, b) {
      let lo = a, hi = b;
      for (let i = 0; i < 12; i++) { const m = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]; if (blocked(m[0], m[1])) lo = m; else hi = m; }
      return hi;
    }
    const J = 4, pos = [], nor = [];
    const at = (s, j) => { const o = -s.hm + (s.hp + s.hm) * j / J; return [s.x + s.nx * o, s.y + s.ny * o]; };
    for (const r of runs) for (let k = 0; k + 1 < r.length; k++) {
      const a = r[k], b = r[k + 1];
      for (let j = 0; j < J; j++) {
        const p0 = at(a, j), p1 = at(a, j + 1), p2 = at(b, j + 1), p3 = at(b, j);
        for (const p of [p0, p1, p2, p0, p2, p3]) groundPut(pos, nor, p[0], p[1], lift);
      }
    }
    if (pos.length) flatGeom(pos, nor, col);
  }
  // Sand: OSM's beach areas grown to the water (southbank.mjs, its outline smoothed), triangulated on the outline itself
  // (a grid of whole squares stepped along it), the triangles cut to under 1.5 m and draped on the ground, with the
  // ground's own normals so the cuts don't show as facets.
  for (const ring of data.sand || data.beach) drape(ring, 1.5, 0.04, "#e9dcbc");
  function drape(ring, step, lift, col) {
    const v2 = []; for (let i = 0; i < ring.length; i += 2) v2.push(new THREE.Vector2(ring[i], ring[i + 1]));
    if (THREE.ShapeUtils.area(v2) < 0) v2.reverse();
    const tris = THREE.ShapeUtils.triangulateShape(v2, []), pos = [], nor = [];
    const put = (x, y) => groundPut(pos, nor, x, y, lift);
    for (const [a, b, c] of tris) {
      const A = v2[a], B = v2[b], C = v2[c], n = Math.max(1, Math.ceil(Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A)) / step));
      const P_ = (i, j) => [A.x + (B.x - A.x) * i / n + (C.x - A.x) * j / n, A.y + (B.y - A.y) * i / n + (C.y - A.y) * j / n];
      for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
        for (const [p, q] of [[i, j], [i + 1, j], [i, j + 1]]) put(...P_(p, q));
        if (i + j < n - 1) for (const [p, q] of [[i + 1, j], [i + 1, j + 1], [i, j + 1]]) put(...P_(p, q));
      }
    }
    if (pos.length) flatGeom(pos, nor, col);
  }
  if (F.length) { const m = new THREE.Mesh(mergeGeometries(F), M.flat); m.receiveShadow = true; m.name = "southbank-ground"; m.layers.set(MIRROR_SKIP); group.add(m); F.forEach(g => g.dispose()); releaseLater(m.geometry); }

  // ======== Water: the lagoon (traced from the photo) and the ponds ========
  {
    const W_ = [];
    // Rings that lie inside another are holes (the island in the upper pool, the rock in the lower).
    const rings = data.lagoon.map(r => ({ r, a: area(r), holes: [] }));
    rings.sort((a, b) => b.a - a.a);
    const outers = [];
    for (const R_ of rings) { const host = outers.find(o => inRing(R_.r[0], R_.r[1], o.r)); if (host) host.holes.push(R_.r); else outers.push(R_); }
    const SHALLOW = new THREE.Color("#a2d9d1"), DEEP = new THREE.Color("#3a97a8"), POND = new THREE.Color("#3f6a5f"), POND2 = new THREE.Color("#5c8a77");
    const sheet = (outer, holes, deepAt, c0, c1, lift) => {
      const v2 = r => { const p = []; for (let i = 0; i < r.length; i += 2) p.push(new THREE.Vector2(r[i], r[i + 1])); if (THREE.ShapeUtils.area(p) < 0) p.reverse(); return p; };
      const shape = v2(outer), hs = holes.map(h => v2(h).reverse());
      const tris = THREE.ShapeUtils.triangulateShape(shape, hs), all = shape.concat(...hs);
      // subdivide each triangle so the sheet follows the ground and carries its depth shading
      // A pool is level: its surface stands at the median ground inside it + 4 cm, lifted only where the ground pokes through.
      const gs = []; for (const [a, b, c] of tris) { const A = all[a], B = all[b], C = all[c]; gs.push(gy((A.x + B.x + C.x) / 3, (A.y + B.y + C.y) / 3)); }
      gs.sort((p, q) => p - q); const L = (gs[gs.length >> 1] ?? 0) + lift;
      const pos = [], col = [];
      const put = (x, y) => { pos.push(wx(x), Math.max(L, gy(x, y) + 0.03), wz(y)); col.push(1, 1, 1); };
      for (const [a, b, c] of tris) {
        const A = all[a], B = all[b], C = all[c], n = Math.max(1, Math.ceil(Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A)) / 1.5));
        const P_ = (i, j) => [A.x + (B.x - A.x) * i / n + (C.x - A.x) * j / n, A.y + (B.y - A.y) * i / n + (C.y - A.y) * j / n];
        for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) {
          for (const [p, q] of [[i, j], [i + 1, j], [i, j + 1]].map(x => x)) put(...P_(p, q));
          if (i + j < n - 1) for (const [p, q] of [[i + 1, j], [i + 1, j + 1], [i, j + 1]]) put(...P_(p, q));
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      faceUp(g); g.attributes.normal.array.fill(0); for (let i = 1; i < g.attributes.normal.array.length; i += 3) g.attributes.normal.array[i] = 1;
      W_.push(g);   // triangulateShape's winding can face down; the surface is level, so its normals are straight up
    };
    for (const o of outers) sheet(o.r, o.holes, 7, SHALLOW, DEEP, 0.06);
    for (const p of data.ponds) sheet(p, [], 3, POND2, POND, 0.05);
    // The colour texture: half-metre texels over the pools, R the distance to the edge as a share of the way to the
    // deep middle (7 m in the lagoon, 3 m in a pond), G 255 in a pond.
    {
      const all = [...outers.map(o => ({ r: o.r, holes: o.holes, deep: 7, pond: 0 })), ...data.ponds.map(r => ({ r, holes: [], deep: 3, pond: 255 }))];
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const { r } of all) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
      const st = 0.5, tw = Math.ceil((x1 - x0) / st) + 2, th = Math.ceil((y1 - y0) / st) + 2, px = new Uint8Array(tw * th * 4);
      x0 -= st; y0 -= st;
      const closed = r => r.concat(r[0], r[1]);
      for (const P0 of all) {
        let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9; const r = P0.r;
        for (let i = 0; i < r.length; i += 2) { bx0 = Math.min(bx0, r[i]); bx1 = Math.max(bx1, r[i]); by0 = Math.min(by0, r[i + 1]); by1 = Math.max(by1, r[i + 1]); }
        const lines = [closed(r), ...P0.holes.map(closed)];
        for (let j = Math.floor((by0 - y0) / st); j <= Math.ceil((by1 - y0) / st) && j < th; j++) for (let i = Math.floor((bx0 - x0) / st); i <= Math.ceil((bx1 - x0) / st) && i < tw; i++) {
          const x = x0 + (i + 0.5) * st, y = y0 + (j + 0.5) * st;
          if (!inRing(x, y, r) || P0.holes.some(h => inRing(x, y, h))) continue;
          const d = Math.min(...lines.map(l => lineDist(x, y, l))), o = (j * tw + i) * 4;
          px[o] = Math.round(255 * Math.min(1, d / P0.deep)); px[o + 1] = P0.pond; px[o + 3] = 255;
        }
      }
      const tex = new THREE.DataTexture(px, tw, th); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
      const pool = M.water.userData.pool; pool.map.value?.dispose?.(); pool.map.value = tex;
      // world x = local x − ox; the texture's u runs east from x0, v south from y0 (world z = local y − oz)
      pool.box.value.set(x0 - ox, y0 - oz, tw * st, th * st);
    }
    if (W_.length) { const m = new THREE.Mesh(mergeGeometries(W_), M.water); m.receiveShadow = true; m.name = "southbank-water"; m.layers.set(MIRROR_SKIP); group.add(m); W_.forEach(g => g.dispose()); releaseLater(m.geometry); }
    // A low concrete coping round the lagoon where it doesn't run onto the sand.
    const nearSand = (x, y) => (data.sand || data.beach).some(r => inRing(x, y, r) || lineDist(x, y, r) < 2.2);
    for (const o of [...outers.map(o => o.r)]) {
      for (let i = 0; i + 3 < o.length + 2; i += 2) {
        const ax = o[i], ay = o[i + 1], bx = o[(i + 2) % o.length], by = o[(i + 3) % o.length], L = Math.hypot(bx - ax, by - ay);
        if (L < 0.05 || nearSand((ax + bx) / 2, (ay + by) / 2)) continue;
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        P.box(wx(mx), gy(mx, my) + 0.1, wz(my), yawFor(bx - ax, by - ay), L + 0.05, 0.2, 0.45, "#d8d2c4");
      }
    }
  }

  // ======== The river wall: balustrade, lamps, benches along the Clem Jones Promenade ========
  for (const run of data.wall) {
    const pts = []; for (let i = 0; i < run.length; i += 4) pts.push(run.slice(i, i + 4));
    let since = 1e9, last = null;
    const flatLine = pts.flatMap(p => [p[0], p[1]]);
    for (const [x, y, nx, ny] of along(flatLine, 2).map(([x, y, tx, ty]) => { let best = pts[0]; for (const p of pts) if (Math.hypot(p[0] - x, p[1] - y) < Math.hypot(best[0] - x, best[1] - y)) best = p; return [x, y, best[2], best[3]]; })) {
      if (!(Math.abs(x - ox) < ox - 2 && Math.abs(y - oz) < oz - 2) || inBuilding(x, y)) { last = null; continue; }
      const g = gy(x, y), p = new THREE.Vector3(wx(x), g, wz(y));
      P.rod(p, p.clone().setY(g + 1.1), 0.035, "#8b918f", 5);
      if (last && last.distanceTo(p) < 2.6) {
        for (const h of [0.35, 0.72]) P.rod(last.clone().setY(last.y + h), p.clone().setY(g + h), 0.018, "#8b918f", 4);
        P.rod(last.clone().setY(last.y + 1.1), p.clone().setY(g + 1.1), 0.04, "#b9bdb9", 6);
      }
      last = p;
      since += 2;
      if (since >= 24) {                                    // a lamp 1.2 m inland, and a bench every other lamp
        since = 0;
        const lx = x - nx * 1.4, ly = y - ny * 1.4, lg = gy(lx, ly), base = new THREE.Vector3(wx(lx), lg, wz(ly));
        P.rod(base, base.clone().setY(lg + 5.2), 0.07, "#3e4543", 8, 0, 0.05);
        P.box(base.x, lg + 5.35, base.z, 0, 0.42, 0.32, 0.42, "#2f3433");
        P.box(base.x, lg + 5.12, base.z, 0, 0.34, 0.14, 0.34, "#fff1d6", 1.2);
        southbankLamps.push([base.x, lg + 5.1, base.z, lg, 0.8]);
        if (R() < 0.55) {
          const bx = x - nx * 3.4, by = y - ny * 3.4, bg = gy(bx, by), yaw = yawFor(-ny, nx);   // along the wall, facing the river
          if (!inBuilding(bx, by)) {
            for (const [k, q] of [-0.18, -0.06, 0.06, 0.18].entries()) P.box(wx(bx) + nx * q, bg + 0.44, wz(by) + ny * q, yaw, 2.0, 0.035, 0.1, k % 2 ? "#8a6a4a" : "#7d5e3f");
            for (const [k, h] of [0.58, 0.7, 0.82].entries()) P.box(wx(bx) - nx * (0.23 + k * 0.025), bg + h, wz(by) - ny * (0.23 + k * 0.025), yaw, 2.0, 0.095, 0.03, k % 2 ? "#7d5e3f" : "#8f6e4c");
            for (const s of [-0.8, 0.8]) P.box(wx(bx) - ny * s, bg + 0.21, wz(by) + nx * s, yaw, 0.08, 0.42, 0.45, "#3e4543");
          }
        }
      }
    }
  }

  // ======== The Nepalese Peace Pagoda (1988) ========
  // Three roofs read off the point cloud: the first's eaves about 5 m over the ground, the second's 8 m, the top 10 m.
  const roofRun = (k, fn) => { const s = P.list.length; fn(); roofsFrom[k] = [s, P.list.length]; };
  if (mine.pagoda >= 0) {
    const b = bs[mine.pagoda], r = b.rings[0], [cx, cy] = centre(r), yaw = -Math.atan2(r[3] - r[1], r[2] - r[0]), g = gy(cx, cy), x = wx(cx), z = wz(cy);
    const TIMBER = "#4a2c1c", DARK = "#2a1a12", BRICK = "#8b3f2c", ROOF = "#4a3d33", GOLD = "#c9a23a";
    P.frustum(x, z, yaw, 6.4, g - 0.4, 6.0, g + 0.7, "#b9a58a");                 // plinth
    P.frustum(x, z, yaw, 4.4, g + 0.7, 4.4, g + 4.2, BRICK);                       // ground storey
    for (let u = -1; u <= 1; u += 2) for (let v = -1; v <= 1; v += 2) { const c = Math.cos(yaw), s = Math.sin(yaw); P.box(x + (u * c + v * s) * 4.45, g + 2.45, z + (-u * s + v * c) * 4.45, yaw, 0.5, 3.5, 0.5, DARK); }
    P.frustum(x, z, yaw, 4.55, g + 3.3, 4.55, g + 4.2, TIMBER);                    // carved frieze under the eaves
    roofRun("pagoda", () => {
      P.frustum(x, z, yaw, 6.6, g + 4.6, 3.4, g + 6.1, ROOF);                     // first roof
      P.frustum(x, z, yaw, 4.8, g + 7.3, 2.4, g + 8.4, ROOF);                     // second
      P.frustum(x, z, yaw, 3.2, g + 9.0, 0.25, g + 10.6, ROOF);                   // top
    });
    P.frustum(x, z, yaw, 6.6, g + 4.45, 6.6, g + 4.6, DARK);                      // eave boards
    P.frustum(x, z, yaw, 3.2, g + 6.0, 3.2, g + 7.4, TIMBER);                      // second storey
    P.frustum(x, z, yaw, 4.8, g + 7.18, 4.8, g + 7.3, DARK);
    P.frustum(x, z, yaw, 2.0, g + 8.3, 2.0, g + 9.1, TIMBER);                      // third
    P.frustum(x, z, yaw, 3.2, g + 8.9, 3.2, g + 9.0, DARK);
    // roof struts, four a side under the first roof
    for (let side = 0; side < 4; side++) for (let i = -1.5; i <= 1.5; i++) {
      const a = yaw + side * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), u = i * 2.2;
      const foot = new THREE.Vector3(x + c * u + s * 4.45, g + 3.3, z - s * u + c * 4.45), head = new THREE.Vector3(x + c * u + s * 5.9, g + 4.6, z - s * u + c * 5.9);
      P.rod(foot, head, 0.07, TIMBER, 4);
    }
    P.rod(new THREE.Vector3(x, g + 10.5, z), new THREE.Vector3(x, g + 12.2, z), 0.28, GOLD, 8, 0.15, 0.05);   // gilded finial
    P.box(x, g + 10.75, z, yaw, 0.7, 0.3, 0.7, GOLD, 0.15);
    for (const k of mine.pavilions) {                                              // the side pavilions
      const pr = bs[k].rings[0], [px, py] = centre(pr), pg = gy(px, py);
      P.frustum(wx(px), wz(py), yaw, 2.0, pg - 0.2, 1.9, pg + 0.5, "#b9a58a");
      P.frustum(wx(px), wz(py), yaw, 1.5, pg + 0.5, 1.5, pg + 2.7, TIMBER);
      roofRun("pav" + k, () => P.frustum(wx(px), wz(py), yaw, 2.4, pg + 2.6, 0.15, pg + 4.4, ROOF));
      P.rod(new THREE.Vector3(wx(px), pg + 4.3, wz(py)), new THREE.Vector3(wx(px), pg + 5.0, wz(py)), 0.12, GOLD, 6, 0.1, 0.03);
    }
  }

  // ======== The Piazza's tensile roof ========
  if (mine.piazza >= 0) {
    const b = bs[mine.piazza], ring = simplify(b.rings[0], 4), [cx, cy] = centre(b.rings[0]), g0 = gy(cx, cy);
    const EAVE = 11.2, CROWN = 18, SCALLOP = 1.4, n = ring.length / 2;
    // Fabric: a fan of sectors from the crown to each corner of the outline, the edge rising between corners.
    const pos = [];
    const at = (k, s, a) => {                                    // sector k, radial s (0 crown, 1 edge), a along the edge
      const ax = ring[2 * k], ay = ring[2 * k + 1], bx = ring[(2 * k + 2) % ring.length], by = ring[(2 * k + 3) % ring.length];
      const ex = ax + (bx - ax) * a, ey = ay + (by - ay) * a, x = cx + (ex - cx) * s, y = cy + (ey - cy) * s;
      const h = CROWN - (CROWN - EAVE) * Math.pow(s, 0.85) + SCALLOP * Math.sin(Math.PI * a) * s * s - 0.9 * Math.sin(Math.PI * a) * s * (1 - s) * 2;
      return [wx(x), g0 + h, wz(y)];
    };
    const NS = 7, NA = 6;
    for (let k = 0; k < n; k++) for (let i = 0; i < NS; i++) for (let j = 0; j < NA; j++) {
      const s0 = i / NS, s1 = (i + 1) / NS, a0 = j / NA, a1 = (j + 1) / NA;
      const p00 = at(k, s0, a0), p01 = at(k, s0, a1), p10 = at(k, s1, a0), p11 = at(k, s1, a1);
      pos.push(...p00, ...p10, ...p11, ...p00, ...p11, ...p01);
    }
    const fab = new THREE.BufferGeometry(); fab.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); fab.computeVertexNormals();
    const nv = pos.length / 3, fc = new Float32Array(nv * 3).fill(0.93), fg = new Float32Array(nv).fill(0.35);
    fab.setAttribute("color", new THREE.BufferAttribute(fc, 3)); fab.setAttribute("glow", new THREE.BufferAttribute(fg, 1));
    const fm = new THREE.Mesh(fab, M.fabric); fm.castShadow = true; fm.receiveShadow = true; fm.name = "piazza-roof"; group.add(fm);
    roofsFrom.piazzaMesh = fm;
    // Edge posts at each corner, the four masts and their stays to the fabric.
    for (let k = 0; k < n; k++) { const x = ring[2 * k], y = ring[2 * k + 1]; P.rod(V(x, y, -0.2), V(x, y, EAVE + 0.2, g0), 0.16, "#d9dcd8", 8); }
    for (const [mx, my] of MASTS) {
      const top = V(mx, my, 26, g0), foot = V(mx, my, 0);
      P.rod(foot, top, 0.32, "#eceeea", 10, 0, 0.18);
      const d = Math.hypot(mx - cx, my - cy), ux = (cx - mx) / d, uy = (cy - my) / d;
      for (const s of [0.45, 0.8]) { const tx = mx + ux * d * s, ty = my + uy * d * s, rr = Math.min(1, Math.hypot(tx - cx, ty - cy) / 37); P.rod(top, V(tx, ty, CROWN - (CROWN - EAVE) * Math.pow(rr, 0.85) + 0.15, g0), 0.03, "#9a9e9b", 4); }
    }
    // The stage on the west side (a guess) and tiers of seats rising away from it, inside the outline.
    let sx = 1e9, sy = 0;
    for (let i = 0; i < b.rings[0].length; i += 2) if (b.rings[0][i] < sx) { sx = b.rings[0][i]; sy = b.rings[0][i + 1]; }
    const ux = cx - sx, uy = cy - sy, ud = Math.hypot(ux, uy), fx = ux / ud, fy = uy / ud, stX = sx + fx * 9, stY = sy + fy * 9;
    const syaw = yawFor(-fy, fx);                               // along the stage's front
    P.box(wx(stX), g0 + 0.6, wz(stY), syaw, 14, 1.2, 8, "#3a3633");
    P.box(wx(stX - fx * 4.2), g0 + 4.2, wz(stY - fy * 4.2), syaw, 15, 8.4, 0.4, "#24272a");
    const SEGS = 24, last = new Array(SEGS).fill(-1);             // the outermost row drawn in each segment: its back is what the street sees
    for (let t = 0; t < 18; t++) {
      const rad = 9 + t * 1.15, h = 0.32 + t * 0.32, segs = SEGS;
      for (let s = 0; s < segs; s++) {
        const a0 = -1.05 + 2.1 * s / segs, a1 = -1.05 + 2.1 * (s + 1) / segs, am = (a0 + a1) / 2;
        const dirx = fx * Math.cos(am) - fy * Math.sin(am), diry = fy * Math.cos(am) + fx * Math.sin(am);
        const px = stX + dirx * rad, py = stY + diry * rad;
        if (!inRing(px, py, b.rings[0]) || lineDist(px, py, b.rings[0]) < 1.5) continue;
        const L = rad * (a1 - a0) + 0.05, yaw = yawFor(-diry, dirx);
        P.box(wx(px), g0 + h / 2, wz(py), yaw, L, h, 1.15, t % 2 ? "#8d8a84" : "#9a968f");
        last[s] = t;
      }
    }
    // The back of the seating (by eye): concrete frames that carry the rows, steel sheeting in ribs between them, a coping
    // with a handrail along the top, and a door under every fifth bay. It was one plain grey wall 40 m long.
    for (let s = 0; s < SEGS; s++) {
      const t = last[s]; if (t < 3) continue;
      const rad = 9 + t * 1.15 + 0.575, h = 0.32 + t * 0.32, da = 2.1 / SEGS, aAt = u => -1.05 + da * (s + u);
      const put = (u, out, y, L, H, D, col) => { const a = aAt(u), dx = fx * Math.cos(a) - fy * Math.sin(a), dy = fy * Math.cos(a) + fx * Math.sin(a); P.box(wx(stX + dx * (rad + out)), g0 + y, wz(stY + dy * (rad + out)), yawFor(-dy, dx), L, H, D, col); };
      const W = rad * da;
      put(0, 0.2, h / 2, 0.42, h, 0.62, "#b9b5ab");
      if (s === SEGS - 1 || last[s + 1] < 3) put(1, 0.2, h / 2, 0.42, h, 0.62, "#b9b5ab");
      const door = s % 5 === 2 && h > 3;
      for (let r = 0; r < 9; r++) { const u = (r + 0.5) / 9; if (door && r > 2 && r < 6) put(u, 0.05, 2.35 + (h - 2.6) / 2, 0.1, Math.max(0.1, h - 2.6), 0.12, "#747a7a"); else put(u, 0.05, h / 2, 0.1, h - 0.3, 0.12, "#747a7a"); }
      if (door) { put(0.5, 0.04, 1.1, W * 0.3, 2.2, 0.1, "#2b3033"); put(0.5, 0.1, 2.28, W * 0.36, 0.14, 0.24, "#b9b5ab"); }
      put(0.5, 0.05, h + 0.02, W + 0.1, 0.34, 0.5, "#c4c0b6");
      put(0.5, 0.12, 0.12, W + 0.1, 0.24, 0.2, "#8f8b83");
      for (const y of [0.62, 1.12]) put(0.5, 0.05, h + y, W + 0.06, 0.05, 0.05, "#c9cdcc");
      put(0, 0.05, h + 0.6, 0.06, 1.1, 0.06, "#c9cdcc");
    }
  }

  // ======== The Wheel of Brisbane ========
  {
    const th = WHEEL.deg * Math.PI / 180, tx = Math.cos(th), tz = Math.sin(th), nx = -tz, nz = tx;
    // the hub stands so the topmost capsule's roof meets the measured top (structures keep their true size)
    const g = gy(WHEEL.x, WHEEL.y), hubY = g + (WHEEL.top - g / W.vex) - (WHEEL.Rc + 1.15), hx = wx(WHEEL.x), hz = wz(WHEEL.y);
    // the legs: an A-frame either side of the plane from the axle's ends to the ground
    const WHITE = "#eef0ee";
    for (const sn of [-1, 1]) {
      const axle = new THREE.Vector3(hx + nx * 2.6 * sn, hubY, hz + nz * 2.6 * sn);
      for (const st of [-1, 1]) {
        const fxw = hx + tx * 9.5 * st + nx * 7.5 * sn, fzw = hz + tz * 9.5 * st + nz * 7.5 * sn;
        P.rod(new THREE.Vector3(fxw, standAt(fxw, fzw) - 0.3, fzw), axle, 0.55, WHITE, 10, 0, 0.42);
      }
      const brace = (k) => { const a = new THREE.Vector3(hx + tx * 9.5 * k * 0.55 + nx * (2.6 + 4.9 * 0.45) * sn, hubY - 14, hz + tz * 9.5 * k * 0.55 + nz * (2.6 + 4.9 * 0.45) * sn); return a; };
      P.rod(brace(-1), brace(1), 0.22, WHITE, 8);
    }
    P.rod(new THREE.Vector3(hx - nx * 3.1, hubY, hz - nz * 3.1), new THREE.Vector3(hx + nx * 3.1, hubY, hz + nz * 3.1), 0.9, "#cfd3d2", 16);   // axle
    // boarding platform
    P.box(hx, g + 0.4, hz, yawFor(tx, tz), 12, 0.8, 7, "#9b9893");
    // the turning part, drawn about the hub: two rims, cross ties, spokes, and the capsules' arms
    const T = pieces(), ring = (off, r, col, glow) => { const gq = new THREE.TorusGeometry(r, 0.26, 6, 96); gq.translate(0, 0, off); T.push(gq, col, glow); };
    ring(-0.9, WHEEL.R, WHITE, 0.9); ring(0.9, WHEEL.R, WHITE, 0.9);
    ring(-0.6, WHEEL.R - 1.6, WHITE, 0); ring(0.6, WHEEL.R - 1.6, WHITE, 0);
    for (let i = 0; i < WHEEL.n; i++) {
      const a = i / WHEEL.n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const rim = r => new THREE.Vector3(c * r, s * r, 0);
      for (const off of [-0.9, 0.9]) { T.rod(new THREE.Vector3(0, 0, off * 2.4), rim(WHEEL.R).setZ(off), 0.045, "#c7cbca", 4); }
      T.rod(rim(WHEEL.R).setZ(-0.9), rim(WHEEL.R).setZ(0.9), 0.1, WHITE, 5);
      T.rod(rim(WHEEL.R).setZ(-0.9), rim(WHEEL.R - 1.6).setZ(0.6), 0.08, WHITE, 4);
      T.rod(rim(WHEEL.R).setZ(0), rim(WHEEL.Rc).setZ(0), 0.14, WHITE, 5);           // the capsule's arm
    }
    const hubG = new THREE.CylinderGeometry(1.6, 1.6, 2.2, 20); hubG.rotateX(Math.PI / 2); T.push(hubG, "#d9dcda", 0.4);
    const turning = new THREE.Mesh(mergeGeometries(T.list), M.solid); T.list.forEach(x => x.dispose());
    spin = new THREE.Group(); spin.position.set(hx, hubY, hz); spin.rotation.set(0, Math.atan2(nx, nz), 0);   // local z along the axle, local x along the plane
    turning.castShadow = true; turning.receiveShadow = true; turning.name = "wheel";
    spin.add(turning); group.add(spin);
    // capsules: glazed pods kept level, in one instanced draw, moved each frame
    const pod = pieces();
    pod.push(new THREE.CylinderGeometry(1.15, 1.15, 2.0, 16, 1).rotateZ(Math.PI / 2).scale(1, 1.0, 0.82), "#e7eaea", 0);
    pod.push(new THREE.CylinderGeometry(1.18, 1.18, 1.3, 16, 1, true).rotateZ(Math.PI / 2).scale(1, 0.62, 0.84).translate(0, 0.12, 0), "#2c3e48", 0.5);
    pod.push(new THREE.BoxGeometry(0.25, 0.5, 0.25).translate(0, 1.25, 0), "#cfd3d2", 0);
    const podG = mergeGeometries(pod.list); pod.list.forEach(x => x.dispose());
    cabins = new THREE.InstancedMesh(podG, M.solid, WHEEL.n);
    cabins.castShadow = true; cabins.receiveShadow = true; cabins.name = "wheel-capsules"; cabins.frustumCulled = false;
    group.add(cabins);
    const o = new THREE.Object3D(), v = new THREE.Vector3(), turn = () => {
      if (!spin || !cabins) return;
      const a = (performance.now() / 1000 / WHEEL.period) * Math.PI * 2;
      spin.children[0].rotation.z = a;
      spin.updateMatrixWorld(true);
      for (let i = 0; i < WHEEL.n; i++) {
        const b = a + i / WHEEL.n * Math.PI * 2;
        v.set(Math.cos(b) * WHEEL.Rc, Math.sin(b) * WHEEL.Rc - 0.15, 0).applyMatrix4(spin.matrixWorld);
        o.position.copy(v); o.rotation.set(0, spin.rotation.y, 0); o.updateMatrix(); cabins.setMatrixAt(i, o.matrix);
      }
      cabins.instanceMatrix.needsUpdate = true;
    };
    turn();
    if (!beforeRender.includes(turnWheel)) beforeRender.push(turnWheel);
    turnFn = turn;
  }

  // ======== The rainforest walk: shrubs and tree ferns under the canopy, off the paths ========
  {
    const shrubs = [], ferns = [], step = low ? 2.6 : 1.8;
    // Within 1.6 m of a path (only those whose box is that near are measured).
    const paths = data.paths.filter(l => l.length >= 4).map(l => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i + 1 < l.length; i += 2) { x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]); y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]); } return { l, x0: x0 - 1.7, y0: y0 - 1.7, x1: x1 + 1.7, y1: y1 + 1.7 }; });
    const onPath = (x, y) => { for (const p of paths) if (x > p.x0 && x < p.x1 && y > p.y0 && y < p.y1 && lineDist(x, y, p.l) < 1.6) return true; return false; };
    // The mapped walls and fences beside the planting (edges.json, local metres), and the nearest to a point: how far its middle is, the way from
    // it to the point, half its thickness.
    const walls = [...(city.data?.edges?.walls || []), ...(city.data?.edges?.fences || []).map(f => ({ t: 0.1, l: f.p }))].map(w => { const l = w.l || []; if (!w.l) for (let k = 0; k < w.p.length; k += 3) l.push(w.p[k], w.p[k + 1]); const xs = l.filter((_, k) => k % 2 === 0), ys = l.filter((_, k) => k % 2); return { l, half: (w.t || 0.3) / 2, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
    const wallBy = (x, y) => {
      let b = null;
      for (const { l, half, box } of walls) {
        if (x < box[0] - 3 || y < box[1] - 3 || x > box[2] + 3 || y > box[3] + 3) continue;
        for (let i = 0; i + 3 < l.length; i += 2) {
          const dx = l[i + 2] - l[i], dy = l[i + 3] - l[i + 1], L = Math.hypot(dx, dy) || 1e-9, t = Math.max(0, Math.min(1, ((x - l[i]) * dx + (y - l[i + 1]) * dy) / (L * L)));
          const qx = l[i] + dx * t, qy = l[i + 1] + dy * t, d = Math.hypot(x - qx, y - qy);
          if (!b || d < b.d) b = { d, half, x: qx, y: qy, nx: d > 0.02 ? (x - qx) / d : -dy / L, ny: d > 0.02 ? (y - qy) / d : dx / L };
        }
      }
      return b;
    };
    // A plant that would come out through the far side of a wall stands back from it by up to 0.9 m, on its own side unless only the other
    // one is planted, and is smaller for what is still missing: [x, y, share of its size]. The rest stay where the draw put them. reach:
    // how wide it spreads; a tree fern's crown passes over a wall, so only its trunk must clear it (reach 0).
    const offWall = (px, py, reach, ring) => {
      const w = wallBy(px, py), clear = h => reach ? reach - h : h + 0.25;
      if (!w || w.d >= clear(w.half)) return [px, py, 1];
      const at = q => [w.x + w.nx * q, w.y + w.ny * q], fits = q => { const [x, y] = at(q); return inRing(x, y, ring) && !inBuilding(x, y) && !onRoad(x, y) && !onPath(x, y); };
      const sg = !fits(1) && fits(-1) ? -1 : 1, from = sg > 0 ? w.d : 0;
      let q = Math.min(clear(w.half), from + 0.9); while (q > from && !fits(q * sg)) q -= 0.1;
      const [x, y] = at(Math.max(q, from) * sg), v = wallBy(x, y);
      return [x, y, reach ? Math.max(0.35, Math.min(1, (v.d + v.half) / reach)) : 1];
    };
    for (const ring of data.woods) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
      for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
        const px = x + (R() - 0.5) * step, py = y + (R() - 0.5) * step;
        if (!inRing(px, py, ring) || inBuilding(px, py) || onRoad(px, py) || onPath(px, py)) continue;
        const k = R(), fern = k < 0.3, h = k < 0.16 ? 2 + R() * 2.6 : 0, s = fern ? (h ? 1 : 0.55) : 0.55 + R() * 0.8, a = R() * 6.28, t = fern ? 0 : R();   // (h 0: a ground fern)
        const [qx, qy, f] = offWall(px, py, h ? 0 : s * (fern ? 2.05 : 1.55), ring), to = [wx(qx), gy(qx, qy), wz(qy)];
        if (fern) ferns.push([...to, h, a, s * f]); else shrubs.push([...to, s * f, a, t]);
      }
    }
    understorey.length = 0;
    if (!low) buildUnderstorey(shrubs, ferns);
    else if (shrubs.length) {
      const m = new THREE.InstancedMesh(bush(), M.leaf, shrubs.length), o = new THREE.Object3D(), c = new THREE.Color();
      shrubs.forEach(([x, y, z, s, a, t], i) => { o.position.set(x, y, z); o.rotation.set(0, a, 0); o.scale.set(s * 1.2, s * (0.9 + t * 0.8), s * 1.2); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, c.copy(GREENS[(t * 4) | 0]).multiplyScalar(1.5)); });
      m.castShadow = true; m.receiveShadow = true; m.name = "rainforest-shrubs"; group.add(m);
    }
    if (low && ferns.length) {
      // a fern's crown: ten fronds, each a bent strip, arching out and down
      const fr = [], NF = 10;
      for (let f = 0; f < NF; f++) {
        const a = f / NF * Math.PI * 2, pos = [], segs = 6, len = 2.2;
        for (let s = 0; s < segs; s++) {
          const q = (t) => { const r = t * len, h = 0.5 * t - 0.9 * t * t, w = 0.32 * Math.sin(Math.PI * Math.min(1, t * 1.15)); return [Math.cos(a) * r, h, Math.sin(a) * r, w]; };
          const [x0, y0, z0, w0] = q(s / segs), [x1, y1, z1, w1] = q((s + 1) / segs), px = -Math.sin(a), pz = Math.cos(a);
          const A = [x0 + px * w0, y0, z0 + pz * w0], B = [x0 - px * w0, y0, z0 - pz * w0], C = [x1 + px * w1, y1, z1 + pz * w1], D = [x1 - px * w1, y1, z1 - pz * w1];
          pos.push(...A, ...B, ...D, ...A, ...D, ...C);
        }
        const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
        const n_ = pos.length / 3, c = new Float32Array(n_ * 3), cc = new THREE.Color(f % 2 ? "#4f8a36" : "#3f7a2e"); for (let i = 0; i < n_; i++) c.set([cc.r, cc.g, cc.b], i * 3);
        g.setAttribute("color", new THREE.BufferAttribute(c, 3)); fr.push(g);
      }
      const crown = mergeGeometries(fr); fr.forEach(g => g.dispose());
      const cm = new THREE.InstancedMesh(crown, M.leaf, ferns.length), o = new THREE.Object3D();
      const tall = ferns.filter(f => f[3] > 0), trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.16, 1, 7).translate(0, 0.5, 0), new THREE.MeshStandardNodeMaterial({ color: 0x4a3a2c, roughness: 0.95 }), Math.max(1, tall.length));
      let ti = 0;
      ferns.forEach(([x, y, z, h, a, s], i) => {
        o.position.set(x, y + h, z); o.rotation.set(0, a, 0); o.scale.set(s, s, s); o.updateMatrix(); cm.setMatrixAt(i, o.matrix);
        if (h > 0) { o.position.set(x, y, z); o.scale.set(1, h, 1); o.updateMatrix(); trunk.setMatrixAt(ti++, o.matrix); }
      });
      trunk.count = ti;
      cm.castShadow = trunk.castShadow = true; cm.receiveShadow = trunk.receiveShadow = true;
      cm.name = "rainforest-ferns"; trunk.name = "rainforest-fern-trunks"; thin(cm); thin(trunk);
      group.add(cm); if (ti) group.add(trunk);
    }
  }

  // ======== One mesh for every solid piece; the pagoda's and pavilions' roofs turn pink with water at the door ========
  if (P.list.length) {
    const starts = []; let n = 0;
    for (const g of P.list) { starts.push(n); n += g.attributes.position.count; }
    const merged = mergeGeometries(P.list); P.list.forEach(g => g.dispose());
    const m = new THREE.Mesh(merged, M.solid); m.castShadow = true; m.receiveShadow = true; m.name = "southbank-solid";
    group.add(m);
    releaseLater(merged, ["color"]);   // phones: freed once uploaded but for the colours (wet roofs; render/release.js)
    const attr = merged.attributes.color, a = attr.array;
    const span = ([s, e]) => ({ start: starts[s], count: (e < starts.length ? starts[e] : n) - starts[s] });
    const reg = (k, sp) => { if (k == null || k < 0 || !sp.count) return; addRoof(k, { ...sp, col: new THREE.Color(a[sp.start * 3], a[sp.start * 3 + 1], a[sp.start * 3 + 2]), attr }); };
    if (roofsFrom.pagoda) reg(mine.pagoda, span(roofsFrom.pagoda));
    for (const k of mine.pavilions || []) if (roofsFrom["pav" + k]) reg(k, span(roofsFrom["pav" + k]));
  }
  if (roofsFrom.piazzaMesh) {
    const f = roofsFrom.piazzaMesh.geometry.attributes.color;
    addRoof(mine.piazza, { start: 0, count: f.count, col: new THREE.Color(0.93, 0.93, 0.93), attr: f });
  }
  scene.add(group);
}

let turnFn = null;
function turnWheel() { turnFn?.(); }

// Footprints walkers keep clear of (people.js), rings in local metres: the lagoon's water, the Wheel's legs and
// platform, the Piazza's stage. The Arbour's columns are thin, and walkers walk under the Arbour.
export function southbankSolids() {
  if (!data) return [];
  const out = [...data.lagoon.filter(r => area(r) > 100), ...data.ponds];
  const th = WHEEL.deg * Math.PI / 180, tx = Math.cos(th), ty = Math.sin(th), nx = -ty, ny = tx;
  const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].flatMap(([u, v]) => [WHEEL.x + tx * u + nx * v, WHEEL.y + ty * u + ny * v]);
  out.push(rect(-6.5, -4, 6.5, 4));
  for (const sn of [-1, 1]) for (const st of [-1, 1]) out.push(rect(9.5 * st - 0.8, 7.5 * sn - 0.8, 9.5 * st + 0.8, 7.5 * sn + 0.8));
  return out;
}

// Whether a surveyed crown or a mapped tree is kept (props.js), local metres: not in the lagoon (the photo survey read
// the pool's turquoise water as crowns), not the Arbour's bougainvillea read as small crowns along its line, not a
// trunk in the Arbour's walk, the Wheel's legs or the Piazza's stage.
export function southbankKeepsTree(x, y, tx = x, ty = y, rad = 3, col = null) {
  if (!data) return true;
  for (const r of data.lagoon) if (inRing(x, y, r) || inRing(tx, ty, r)) return false;
  if (col && col[2] > col[0] + 18 && col[1] > col[0] + 8 && x > 640 && x < 820 && y > 1600 && y < 1820) return false;   // turquoise "crowns"
  for (const l of data.arbour) {
    const d = lineDist(tx, ty, l);
    if (d < 3.0) return false;
    if (rad < 3.5 && lineDist(x, y, l) < 3.2) return false;
  }
  const th = WHEEL.deg * Math.PI / 180, u = (tx - WHEEL.x) * Math.cos(th) + (ty - WHEEL.y) * Math.sin(th), v = -(tx - WHEEL.x) * Math.sin(th) + (ty - WHEEL.y) * Math.cos(th);
  if (Math.abs(u) < 12 && Math.abs(v) < 9) return false;
  return true;
}

// ---- small things ----
// The turn about y that takes a box's (or a shape's) local x to the world direction (dx, dz).
const yawFor = (dx, dz) => Math.atan2(-dz, dx);
// Face every triangle of a non-indexed sheet up (triangulation and ribbons can wind either way).
// faceUp without recomputing normals (for a mesh that carries the ground's own).
function faceUpKeep(g) {
  const a = g.attributes.position.array, n = g.attributes.normal.array;
  for (let i = 0; i < a.length; i += 9) {
    const ux = a[i + 3] - a[i], uz = a[i + 5] - a[i + 2], vx = a[i + 6] - a[i], vz = a[i + 8] - a[i + 2];
    if (uz * vx - ux * vz < 0) for (let k = 0; k < 3; k++) { for (const arr of [a, n]) { const t = arr[i + 3 + k]; arr[i + 3 + k] = arr[i + 6 + k]; arr[i + 6 + k] = t; } }
  }
  return g;
}
function faceUp(g) {
  const a = g.attributes.position.array;
  for (let i = 0; i < a.length; i += 9) {
    const ux = a[i + 3] - a[i], uz = a[i + 5] - a[i + 2], vx = a[i + 6] - a[i], vz = a[i + 8] - a[i + 2];
    if (uz * vx - ux * vz < 0) for (let k = 0; k < 3; k++) { const t = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = t; }
  }
  g.computeVertexNormals();
  return g;
}
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// A value noise in 3D (for where the bracts are on a clump), about −0.5…0.5 + 0.5.
function noise3(x, y, z) {
  const h = (i, j, k) => { let n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return n - Math.floor(n); };
  const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z), u = x - fx, v = y - fy, w = z - fz;
  const s = t => t * t * (3 - 2 * t), L = (a, b, t) => a + (b - a) * s(t);
  return L(L(L(h(fx, fy, fz), h(fx + 1, fy, fz), u), L(h(fx, fy + 1, fz), h(fx + 1, fy + 1, fz), u), v),
           L(L(h(fx, fy, fz + 1), h(fx + 1, fy, fz + 1), u), L(h(fx, fy + 1, fz + 1), h(fx + 1, fy + 1, fz + 1), u), v), w);
}
// A lumpy ball of radius about r (an icosahedron, its vertices pushed in and out), indexed, smooth normals.
function lumpy(r, detail, seed, amt) {
  const g = mergeVerts(new THREE.IcosahedronGeometry(r, detail)), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + (noise3(x * 1.7 + seed, y * 1.7, z * 1.7) - 0.5) * 2 * amt;
    p.setXYZ(i, x * k, y * k * (y < 0 ? 0.7 : 1), z * k);
  }
  g.computeVertexNormals();
  return g;
}
// A shrub for phones, 1 m in radius, its foot at 0: ten bunches of leaves (icosahedra knocked out of shape) heaped into a dome,
// each lit as part of the whole, pale on top and dark underneath and where bunches meet. What lies wholly inside another bunch is left
// out: about 150 triangles (the plain ball had 80).
function bush() {
  const r = mulberry(4177), B = [[0, 0.5, 0, 0.66, 0.95]], pos = [], nor = [], col = [], tri = [];
  for (let i = 0; i < 6; i++) { const a = (i + r() * 0.5) / 6 * 6.283, q = 0.56 + r() * 0.16; B.push([Math.cos(a) * q, 0.3 + r() * 0.16, Math.sin(a) * q, 0.36 + r() * 0.1, 0.8 + r() * 0.3]); }
  for (let i = 0; i < 3; i++) { const a = (i + 0.3 + r() * 0.5) / 3 * 6.283, q = 0.34 + r() * 0.14; B.push([Math.cos(a) * q, 0.84 + r() * 0.2, Math.sin(a) * q, 0.3 + r() * 0.1, 0.9 + r() * 0.3]); }
  const V = B.map(([x, y, z, R]) => { const g = mergeVerts(new THREE.IcosahedronGeometry(1, 0)), p = g.attributes.position, t = r() * 6.283, u = r() * 3; return { idx: g.index.array, v: Array.from({ length: p.count }, (_, i) => { const k = R * (0.72 + r() * 0.62), d = new THREE.Vector3().fromBufferAttribute(p, i).applyAxisAngle(new THREE.Vector3(0, 1, 0), t).applyAxisAngle(new THREE.Vector3(1, 0, 0), u); return [x + d.x * k, Math.max(0, y + d.y * k * 0.9), z + d.z * k, d]; }) }; });
  const deep = (P, me) => { let d = 0; B.forEach(([x, y, z, R], j) => { if (j !== me) d = Math.max(d, 1 - Math.hypot(P[0] - x, P[1] - y, P[2] - z) / R); }); return d; };   // 0 outside every other bunch … 1 at the middle of one
  V.forEach(({ idx, v }, b) => {
    const D = v.map(P => deep(P, b)), at = pos.length / 3;
    v.forEach((P, k) => {
      const n = new THREE.Vector3(P[0], P[1] - 0.25, P[2]).normalize().multiplyScalar(0.8).add(P[3]).normalize();
      const c = B[b][4] * Math.min(1.1, 0.5 + 0.5 * P[1]) * (0.82 + 0.18 * P[3].y) * (1 - 0.6 * Math.min(1, D[k] * 2.5));
      pos.push(P[0], P[1], P[2]); nor.push(n.x, n.y, n.z); col.push(c * (0.94 + 0.12 * P[1]), c, c * 0.88);
    });
    for (let i = 0; i < idx.length; i += 3) {
      const T = [idx[i], idx[i + 1], idx[i + 2]];
      if (!T.every(k => D[k] > 0.04) && !T.every(k => v[k][1] < 0.15)) tri.push(...T.map(k => at + k));
    }
  });
  const g = new THREE.BufferGeometry();
  for (const [k, a] of [["position", pos], ["normal", nor], ["color", col]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, 3));
  g.setIndex(tri);
  return g;
}
function mergeVerts(g) {
  // IcosahedronGeometry is non-indexed in three: weld it so the lumps stay closed
  const p = g.attributes.position, map = new Map(), idx = [], pos = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    let k = map.get(key);
    if (k == null) { k = pos.length / 3; map.set(key, k); pos.push(p.getX(i), p.getY(i), p.getZ(i)); }
    idx.push(k);
  }
  const out = new THREE.BufferGeometry(); out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); out.setIndex(idx);
  return out;
}
// Drop ring points closer than `d` m to the last kept (the Piazza's small notches).
function simplify(r, d) {
  const out = [r[0], r[1]];
  for (let i = 2; i < r.length; i += 2) if (Math.hypot(r[i] - out[out.length - 2], r[i + 1] - out[out.length - 1]) >= d) out.push(r[i], r[i + 1]);
  if (out.length > 4 && Math.hypot(out[0] - out[out.length - 2], out[1] - out[out.length - 1]) < d) out.length -= 2;
  return out;
}

// ---------- the rainforest walk's planting on computers ----------
const GREENS = ["#3d5430", "#4a6036", "#34492c", "#586d3d"].map(s => new THREE.Color(s));

// A tree fern's or ground fern's crown, 2.2 m to a frond's tip: `count` fronds that rise, arch and droop. detail: every
// leaflet a sliver either side of the rib (a frond was one flat strip 60 cm wide, and a crown read as a beach umbrella);
// otherwise two narrow strips a frond, for the distance.
function fernCrown(count, detail) {
  const pos = [], col = [], r = rng(907), a = new THREE.Color("#486533"), b = new THREE.Color("#6b8745"), c = new THREE.Color();
  const tri = (A, B, C, t) => { pos.push(...A, ...B, ...C); c.copy(a).lerp(b, t); for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b); };
  for (let f = 0; f < count; f++) {
    const an = (f + r() * 0.6) / count * Math.PI * 2, len = 1.7 + r() * 0.6, up = 0.75 + r() * 0.75, droop = 1.25 + r() * 0.5, tone = r() * 0.6;
    const cx = Math.cos(an), cz = Math.sin(an), at = t => [cx * len * t * (1 - 0.12 * t), up * t - droop * t * t, cz * len * t * (1 - 0.12 * t)];
    const wide = t => 0.36 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.1 + 0.9 * t)), 0.7);
    const off = (P, s, w, along, dy) => [P[0] - cz * s * w + cx * along, P[1] + dy, P[2] + cx * s * w + cz * along];
    const n = detail ? 17 : 4;
    for (let k = 0; k < n; k++) {
      const t0 = 0.1 + 0.9 * k / n, t1 = 0.1 + 0.9 * (k + 1) / n, P0 = at(t0), P1 = at(t1), w = wide((t0 + t1) / 2);
      if (detail) {
        const step = len * 0.9 / n;
        for (const s of [-1, 1]) tri(off(P0, s, 0.008, 0, 0), off(P0, s, 0.008, step * 0.78, 0), off(P0, s, w * (0.86 + r() * 0.2), step * 1.1, -w * (0.28 + r() * 0.16)), tone + r() * 0.4);
        tri(off(P0, 1, 0.012, 0, 0.004), off(P0, -1, 0.012, 0, 0.004), P1, 0);
      } else for (const s of [-1, 1]) { const w0 = wide(t0) * 0.62, w1 = wide(t1) * 0.62, A = off(P0, s, w0, 0, -w0 * 0.3), B = off(P1, s, w1, 0, -w1 * 0.3); tri(P0, A, B, tone); tri(P0, B, P1, tone); }
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  // Lit from above as a mass: a leaflet's own slope made half of each frond black.
  const N = g.attributes.normal; for (let i = 0; i < N.count; i++) { const s = N.getY(i) < 0 ? -1 : 1, x = N.getX(i) * s * 0.6, y = N.getY(i) * s + 0.7, z = N.getZ(i) * s * 0.6, l = Math.hypot(x, y, z); N.setXYZ(i, x / l, y / l, z / l); }
  return g;
}

function buildUnderstorey(shrubs, ferns) {
  const o = new THREE.Object3D(), lump = lumpy(1, 1, 311, 0.28); lump.translate(0, 0.55, 0);
  lump.setAttribute("color", new THREE.BufferAttribute(new Float32Array(lump.attributes.position.count * 3).fill(1), 3));
  const frond = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, side: THREE.DoubleSide }); frond.colorNode = vertexColor().rgb;
  const bole = new THREE.MeshStandardNodeMaterial({ roughness: 0.95 }), q = positionWorld;
  bole.colorNode = color(0x4f4438).mul(noise2(vec2(q.x.add(q.z).mul(14), q.y.mul(26))).x.mul(0.6).add(noise2(vec2(q.x.sub(q.z).mul(4), q.y.mul(3))).y.mul(0.3)).add(0.9));        // the old fronds' stubs, in rings
  const crowns = [fernCrown(13, true), fernCrown(10, false)], stem = new THREE.CylinderGeometry(0.1, 0.17, 1, 9).translate(0, 0.5, 0);
  const all = [...shrubs.map(s => ({ s })), ...ferns.map(f => ({ f }))];
  for (const list of blocks(all, e => { const v = e.s || e.f; return [v[0], v[2]]; }, 40)) {
    const S_ = list.filter(e => e.s).map(e => e.s), F = list.filter(e => e.f).map(e => e.f), near = [], far = [], box = [1e9, 1e9, -1e9, -1e9];
    for (const e of list) { const [x, , z] = e.s || e.f; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
    if (S_.length) {
      near.push(shrubMesh(S_.map(([x, y, z, s, a, t]) => [new THREE.Vector3(x, y - 0.05, z), a, new THREE.Vector3(s * 1.25, s * (1.35 + t * 0.9), s * 1.25), GREENS[(t * 4) | 0]])));
      const m = new THREE.InstancedMesh(lump, mats.leaf, S_.length);
      S_.forEach(([x, y, z, s, a, t], i) => { o.position.set(x, y, z); o.rotation.set(0, a, 0); o.scale.set(s * 1.2, s * (0.9 + t * 0.8), s * 1.2); o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, GREENS[(t * 4) | 0]); });
      far.push(m);
    }
    if (F.length) {
      for (const [k, to] of [[0, near], [1, far]]) {
        const m = new THREE.InstancedMesh(crowns[k], frond, F.length);
        F.forEach(([x, y, z, h, a, s], i) => { o.position.set(x, y + (h || 0.04), z); o.rotation.set(0, a, 0); o.scale.setScalar(s); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
        to.push(m);
      }
      const T = F.filter(f => f[3] > 0);
      if (T.length) { const m = new THREE.InstancedMesh(stem, bole, T.length); T.forEach(([x, y, z, h, a], i) => { o.position.set(x, y - 0.1, z); o.rotation.set(0, a, 0); o.scale.set(1, h + 0.12, 1); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); m.castShadow = m.receiveShadow = true; m.name = "rainforest-fern-trunks"; thin(m); group.add(m); }
    }
    for (const m of [...near, ...far]) { m.castShadow = m.receiveShadow = true; m.name ||= "rainforest"; group.add(m); }
    for (const m of near) m.visible = false;
    understorey.push({ near, far, box });
  }
}
