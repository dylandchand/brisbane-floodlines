// Trees from a few instanced parts: a tapered trunk with a flared foot, a few main limbs reaching into the crown,
// and a crown of several smaller leaf clumps instead of one or two big blobs (which read as huge flat facets from
// underneath). Clumps sit round the crown's centre, upper ones a little lighter and lower ones darker, each
// faceted lightly (normals bent halfway toward the clump's centre) and dappled lighter and darker across it.
// Trees farther than 230 m from the camera, and all of them on phones (the low tier), keep the older one or two
// blobs over the slimmer trunk. Within 90 m the clumps are finer and wear leaf cards: alpha-cut quads scattered over
// each clump's surface, drawn from a canvas of leaves and tinted by the crown's colour, so the crown's edge is
// leafy rather than faceted (they thin out from 50 m to 85 m, so they don't pop in). Limbs are darker than the
// trunk and end inside the clumps. A crown over a carriageway is lifted to clear it by 4.5 m, over a footpath by 3 m
// (props.js says which): its underside rises and its measured top stays, the trunk taller to suit.
// The crown's centre, size and colour come from the caller (props.js: the photo survey, or a tree type).
import { sendFirst } from "../render/upload.js";
import * as THREE from "three/webgpu";
import { positionWorld, vec3, float, varying, mx_noise_float, texture, uniform, uv, smoothstep, mix, distance } from "three/tsl";
import { rng } from "./layout.js";
import { FAR_LAYER, isLite } from "../render/engine.js";

const UP = new THREE.Vector3(0, 1, 0);

// A lumpy blob (the far crowns): an icosahedron with its corners pushed in and out, shaded between flat and round.
function blobGeometry(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, r = rng(seed), bump = new Map();
  for (let k = 0; k < p.count; k++) {
    const key = `${p.getX(k).toFixed(3)},${p.getY(k).toFixed(3)},${p.getZ(k).toFixed(3)}`;
    if (!bump.has(key)) bump.set(key, 0.8 + r() * 0.38);
    const s = bump.get(key);
    p.setXYZ(k, p.getX(k) * s, p.getY(k) * s, p.getZ(k) * s);
  }
  return blobNormals(g);
}
function blobNormals(g) {
  g.computeVertexNormals();
  const n = g.attributes.normal, p = g.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let k = 0; k < n.count; k++) {
    a.fromBufferAttribute(n, k).multiplyScalar(0.45);
    b.fromBufferAttribute(p, k).normalize().multiplyScalar(0.55);
    a.add(b).normalize();
    n.setXYZ(k, a.x, a.y, a.z);
  }
  return g;
}
// The same blob with fewer corners, for farther away (80 triangles at detail 1, 20 at detail 0, against the near
// blob's 180): each corner sits where its direction meets the finer blob's surface, so the shape keeps its lumps
// and nothing pops when a tree crosses from one to the other.
function blobLike(fine, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, f = fine.attributes.position;
  const ray = new THREE.Ray(new THREE.Vector3()), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), hit = new THREE.Vector3();
  for (let k = 0; k < p.count; k++) {
    ray.direction.fromBufferAttribute(p, k).normalize();
    let r = 1;
    for (let t = 0; t < f.count; t += 3) {
      A.fromBufferAttribute(f, t); B.fromBufferAttribute(f, t + 1); C.fromBufferAttribute(f, t + 2);
      if (ray.intersectTriangle(A, B, C, false, hit)) { r = hit.length(); break; }
    }
    p.setXYZ(k, ray.direction.x * r, ray.direction.y * r, ray.direction.z * r);
  }
  return blobNormals(g);
}
// The far trunk: four sides, no flare (8 triangles against 64; under a pixel across from where it is drawn).
const farTrunkGeometry = () => new THREE.LatheGeometry([new THREE.Vector2(1.05, -0.02), new THREE.Vector2(0.6, 1)], 4);
// A leaf clump near the camera: an icosahedron pushed in and out by a smooth function of direction (so the finer
// build within CLOSE m has the same shape as the coarser one beyond it), normals mostly round.
function bumpOf(seed) {
  const r = rng(seed), a = Array.from({ length: 9 }, () => r() * 6.3);
  return (x, y, z) => 1 + 0.075 * Math.sin(3.1 * x + a[0]) * Math.sin(2.7 * y + a[1]) + 0.06 * Math.sin(4.3 * z + 1.7 * x + a[2])
    + 0.05 * Math.sin(5.1 * y + 2.3 * z + a[3]) + 0.035 * Math.sin(7.3 * x - 3.1 * z + a[4]);
}
function clumpGeometry(seed, detail, core = 1) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, bump = bumpOf(seed);
  for (let k = 0; k < p.count; k++) {
    const s = bump(p.getX(k), p.getY(k), p.getZ(k)) * core;
    p.setXYZ(k, p.getX(k) * s, p.getY(k) * s, p.getZ(k) * s);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let k = 0; k < n.count; k++) {
    a.fromBufferAttribute(n, k).multiplyScalar(0.3);
    b.fromBufferAttribute(p, k).normalize().multiplyScalar(0.7);
    a.add(b).normalize();
    n.setXYZ(k, a.x, a.y, a.z);
  }
  return g;
}
// Leaf cards for a clump: n quads over its surface (as clumpGeometry(seed) bumps it), each facing out within about
// 35°, turned at random in its plane, 0.44–0.64 of the clump's radius across, centred from just under the surface
// to over it so the edge breaks up (the clump under them is drawn smaller, 0.86, so the cards make the outline).
// Normals lean to the clump's round ones, so cards shade with it. Each card is two quads back to back (a
// double-sided material would flip the normals of the back faces inward).
function cardGeometry(seed, n) {
  const r = rng(seed), bump = bumpOf(seed), pos = [], nor = [], uvs = [], idx = [];
  const d = new THREE.Vector3(), nc = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), c = new THREE.Vector3(), v = new THREE.Vector3(), w = new THREE.Vector3();
  for (let k = 0; k < n; k++) {
    const u = r() * 2 - 1, ph = r() * Math.PI * 2, sq = Math.sqrt(1 - u * u);
    d.set(sq * Math.cos(ph), u * 0.9 + 0.1, sq * Math.sin(ph)).normalize();
    c.copy(d).multiplyScalar(bump(d.x, d.y, d.z) * (0.88 + r() * 0.22));
    nc.copy(d).add(v.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.2)).normalize();
    t1.set(0, 1, 0).cross(nc); if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0);
    t1.normalize(); t2.crossVectors(nc, t1);
    const ang = r() * Math.PI * 2, cs = Math.cos(ang), sn = Math.sin(ang), hs = 0.22 + r() * 0.1;
    v.copy(t1).multiplyScalar(cs).addScaledVector(t2, sn); w.copy(t2).multiplyScalar(cs).addScaledVector(t1, -sn);
    const b = pos.length / 3;
    for (const [a1, a2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = c.x + (v.x * a1 + w.x * a2) * hs, py = c.y + (v.y * a1 + w.y * a2) * hs, pz = c.z + (v.z * a1 + w.z * a2) * hs;
      pos.push(px, py, pz);
      const L = Math.hypot(px, py, pz) || 1, nx = px / L * 0.72 + nc.x * 0.28, ny = py / L * 0.72 + nc.y * 0.28, nz = pz / L * 0.72 + nc.z * 0.28, M = Math.hypot(nx, ny, nz);
      nor.push(nx / M, ny / M, nz / M);
      uvs.push((a1 + 1) / 2, (a2 + 1) / 2);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3, b, b + 2, b + 1, b, b + 3, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}
// The leaves on a card, drawn once on a canvas: a spray of about 90 pointed leaves on a few twigs, light greys with
// a little warmth and coolness (the crown's colour tints them), darker toward the middle; transparent between.
let leafTex = null;
function leafTexture() {
  if (leafTex) return leafTex;
  const N = 256, cv = document.createElement("canvas"); cv.width = cv.height = N;
  const g = cv.getContext("2d"), r = rng(2718);
  g.clearRect(0, 0, N, N);
  g.lineCap = "round";
  for (let k = 0; k < 5; k++) {                     // twigs from the middle out
    const a = r() * 6.3;
    g.strokeStyle = "rgb(80,66,52)"; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(N / 2, N / 2); g.lineTo(N / 2 + Math.cos(a) * N * 0.4, N / 2 + Math.sin(a) * N * 0.4); g.stroke();
  }
  for (let k = 0; k < 92; k++) {
    const rad = Math.sqrt(r()) * N * 0.4, a = r() * 6.3, x = N / 2 + Math.cos(a) * rad, y = N / 2 + Math.sin(a) * rad;
    const L = N * (0.07 + r() * 0.05), W = L * (0.32 + r() * 0.12), rot = a + (r() - 0.5) * 1.6;
    const l = Math.round(150 + r() * 80 + rad / (N * 0.4) * 25), warm = Math.round((r() - 0.4) * 22);
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = `rgb(${Math.min(255, l + warm)},${Math.min(255, l + 6)},${Math.max(0, l - warm - 12)})`;
    g.beginPath(); g.moveTo(-L / 2, 0); g.quadraticCurveTo(0, -W, L / 2, 0); g.quadraticCurveTo(0, W, -L / 2, 0); g.fill();
    g.strokeStyle = `rgba(255,255,240,0.25)`; g.lineWidth = 1;
    g.beginPath(); g.moveTo(-L / 2, 0); g.lineTo(L / 2, 0); g.stroke();
    g.restore();
  }
  leafTex = new THREE.CanvasTexture(cv);
  leafTex.colorSpace = THREE.NoColorSpace;          // a multiplier on the crown's colour, not a colour
  leafTex.anisotropy = 4;
  return leafTex;
}
// The camera's position, for the leaf cards' fade.
const uEye = uniform(new THREE.Vector3());
// A palm's head: twelve fronds radiating from the top, rising a little and then drooping, each a strip folded
// into a shallow V along its midrib, reach 1. Drawn from both sides.
function frondGeometry(seed) {
  const r = rng(seed), pos = [], idx = [], NF = 12, NS = 8;
  for (let f = 0; f < NF; f++) {
    const a = f * Math.PI * 2 / NF + (r() - 0.5) * 0.3, ca = Math.cos(a), sa = Math.sin(a);
    const rise = 0.22 + r() * 0.2 - (f % 3 === 0 ? 0.25 : 0), droop = 0.55 + r() * 0.3, len = 0.85 + r() * 0.2;
    const base = pos.length / 3;
    for (let k = 0; k <= NS; k++) {
      const t = k / NS, d = t * len, y = rise * t - droop * t * t, w = 0.17 * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.05));
      const fold = w * 0.35;
      // left edge, midrib, right edge
      pos.push(ca * d - sa * w, y - fold, sa * d + ca * w, ca * d, y, sa * d, ca * d + sa * w, y - fold, sa * d - ca * w);
    }
    for (let k = 0; k < NS; k++) {
      const p0 = base + k * 3, p1 = p0 + 3;
      idx.push(p0, p0 + 1, p1 + 1, p0, p1 + 1, p1, p0 + 1, p0 + 2, p1 + 2, p0 + 1, p1 + 2, p1 + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// Radius 1 at the foot (flared to 1.35), 0.6 at the top; height 1.
const trunkGeometry = seg => new THREE.LatheGeometry([[1.35, -0.02], [1.12, 0.03], [0.92, 0.12], [0.78, 0.4], [0.6, 1]].map(([x, y]) => new THREE.Vector2(x, y)), seg);
const limbGeometry = seg => new THREE.CylinderGeometry(0.28, 1, 1, seg, 1, true).translate(0, 0.5, 0);

// Trees within NEAR of the camera get the clumps and limbs; farther ones keep one or two blobs, as before (all 44k
// clumps in the shadow pass cost about a millisecond a frame). Rebuilt when the camera moves MOVE.
const NEAR = 230, CLOSE = 90, MOVE = 12;
// Farther still, the blobs lose corners: the near blob (180 triangles) to FAR1, 80 to FAR2, 20 beyond (phones: their
// 80 to FAR1, 20 beyond), and past FAR1 the trunk has four sides. Those far parts are drawn on FAR_LAYER, which the
// sun's sharp near map leaves out while its square lies within FAR1 of the camera (sky.js).
export const FAR1 = 600, FAR2 = 1200;
// A crown the photo saw out over the road from a trunk on the footpath: the crown sits over the trunk's top, moved
// toward that side by up to SIDE of its radius, and spreads out on that side by up to SPREAD of it (props.js caps the
// trunk's lean at 8°, so the trunk can't carry the crown out there itself).
const SIDE = 0.15, SPREAD = 0.85, NSIDE = 0.1, NSPREAD = 0.6;

// Pack instance items ([position, rotation (a number: about the vertical), scale, colour]) into matrices and colours.
function pack(items) {
  const M = new Float32Array(items.length * 16), C = new Float32Array(items.length * 3), m = new THREE.Matrix4(), q = new THREE.Quaternion();
  items.forEach(([p, rot, s, c], k) => {
    m.compose(p, typeof rot === "number" ? q.setFromAxisAngle(UP, rot) : rot, s).toArray(M, k * 16);
    C[k * 3] = c.r; C[k * 3 + 1] = c.g; C[k * 3 + 2] = c.b;
  });
  return { M, C };
}
function lodMesh(geometry, material, cap) {
  const m = new THREE.InstancedMesh(geometry, material, Math.max(1, cap));
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3), 3);
  m.count = 0; m.frustumCulled = false;                // instances change; they span the tile anyway
  m.castShadow = m.receiveShadow = true;
  return m;
}

// Tall narrow crowns. The photo survey reads a crown's radius from the canopy it sees from above, which squeezes a
// tree standing among others to a sliver and a slender tree to its tip: a 1.9 m "crown" on an 18 m tree. Drawn as a
// round crown (or a few clumps) at the top, that read as a small ball on a long bare pole. A broadleaf tree 8 m or
// taller and over 3.2 times its crown radius gets a long crown down the trunk instead, in layers ("column" for a
// dense narrow broadleaf, an open, ragged version for eucalypts); conifers already carry tiers down the trunk.
export const isNarrow = (form, H, R) => form === "column" || ((form === "eucalypt" || form === "round") && H >= 8 && H / R >= 3.2);
// The radius a crown is drawn at: the photo's, widened on tall narrow crowns toward a slender tree's usual spread
// (a slender eucalypt or brush box spreads about 0.35–0.4 of its height: a radius of 0.19 or 0.17 of it; a pine 0.13),
// at most twice the photo's. props.js tests the street clearance with it.
export function drawnRadius(form, H, R) {
  if (form === "conifer") return Math.min(1.5 * R, Math.max(R, 0.13 * H));
  if (isNarrow(form, H, R)) return Math.min(2 * R, Math.max(R, (form === "eucalypt" ? 0.19 : 0.17) * H));
  return R;
}

// low: the phone tier (blobs only). instanced(geometry, material, items) and std(options) come from props.js.
export function treeMaker(low) {
  const rs = rng(90210), V = 3;                     // its own random stream, so props.js's draws don't shift
  const rx = rng(4471);                             // the spread clumps' own, so other trees' draws from rs don't shift
  const trunks = [], blobs = [], limbs = [], fronds = [], clumps = Array.from({ length: V }, () => []), trees = [], lifted = { n: 0, m: 0 };
  const top = new THREE.Vector3(), foot = new THREE.Vector3(), dir = new THREE.Vector3();

  // Base (x, y, z) on the ground, `lean` the trunk's rotation (a number: a turn about the vertical), height H,
  // crown radius R and squash sy, crown centre (cx, cz), leaf tint, bark colour; flat for umbrella crowns. `form`
  // picks the tree's build (props.js decides it from the crown's measured shape): round (the default), umbrella,
  // fig (a buttressed trunk under a broad low dome), eucalypt (a pale trunk under an open, scattered crown),
  // palm (a slim trunk and a head of fronds) or conifer (a straight trunk to the top, with tiers of foliage).
  // minBase: how far the crown must clear the ground at the trunk (4.65 over a carriageway, 3 over a footpath: props.js).
  function add({ x, y, z, lean, H, R, sy, cx, cz, tint, bark, flat = false, form = flat ? "umbrella" : "round", minBase = 0 }) {
    const q = typeof lean === "number" ? new THREE.Quaternion().setFromAxisAngle(UP, lean) : lean.clone();
    foot.set(x, y - 0.15, z);
    const t = { x: cx, y: y + H * 0.6, z: cz, fx: x, fy: y, fz: z, t0: trunks.length, b0: blobs.length, c0: clumps.map(l => l.length), l0: limbs.length, f0: fronds.length, need: minBase && form !== "palm" ? y + minBase : null };
    trees.push(t);
    const put = (px, py, pz, rc, vs, dl, hue = 0, R_ = rs) => {
      clumps[Math.floor(R_() * V)].push([new THREE.Vector3(px, py, pz), R_() * 6.3, new THREE.Vector3(rc, rc * vs, rc),
        tint.clone().offsetHSL(hue + (R_() - 0.5) * 0.025, 0, dl + (R_() - 0.5) * 0.04)]);
    };
    // The spread toward where the photo saw the crown (cx, cz), from a point over the trunk: the crown's middle moves
    // toward it by up to side × the radius, and (sx, sz) is how much farther its clumps on that side reach (up to
    // spread × the radius). A clump at direction (ux, uz) from the middle moves out by the spread times how squarely it
    // faces that way.
    const sp = { x: 0, z: 0, sx: 0, sz: 0, s: 0 };
    const spread = (ax, az, Rr, side, most) => {
      const ox = cx - ax, oz = cz - az, o = Math.hypot(ox, oz);
      sp.x = ax; sp.z = az; sp.sx = sp.sz = sp.s = 0;
      if (o < 0.05) return sp;
      const k = Math.min(o, side * Rr), s = Math.min(o - k, most * Rr);
      sp.x = ax + ox / o * k; sp.z = az + oz / o * k; sp.s = s; sp.sx = ox / o * s; sp.sz = oz / o * s;
      return sp;
    };
    const facing = (ux, uz) => (sp.s > 0 ? Math.max(0, (ux * sp.sx + uz * sp.sz) / (Math.hypot(ux, uz) * sp.s || 1)) : 0);
    // The far blob, stretched toward the spread: its rotation turns its x axis that way.
    const blobTurn = r0 => (sp.s > 0.05 ? Math.atan2(-sp.sz, sp.sx) : r0);
    // Limbs end inside the clumps they reach for, darker than the trunk (in the crown's shade).
    const limbBark = bark.clone().multiplyScalar(0.55);
    const limb = (from, ex, ey, ez, r, k = 0.6) => {
      dir.set(ex, ey, ez).sub(from);
      const L = dir.length() * k; if (L < 0.4) return;
      dir.normalize();
      limbs.push([from.clone(), new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(r, L, r), limbBark, [ex, ey, ez, k]]);
    };
    // Lift the crown's underside so its lowest leaves clear minBase over the trunk's foot, keeping its top where it
    // was measured: the crown is squashed between the new underside and the old top (no flatter than 55% of its
    // depth, or 2.5 m; then the top rises too). The trunk grows to suit; whatever rises moves sideways with the
    // trunk's lean (so the crown stays over the trunk), and the limbs start that much higher up the trunk and are
    // aimed again at where their clumps went.
    const lift = ti => {
      if (!minBase) return;
      let lo = Infinity, hi = -Infinity;
      const span = (py, sy, k) => { lo = Math.min(lo, py - sy * k); hi = Math.max(hi, py + sy * k); };
      for (let k = t.b0; k < blobs.length; k++) span(blobs[k][0].y, blobs[k][2].y, 1);
      clumps.forEach((l, v) => { for (let k = t.c0[v]; k < l.length; k++) span(l[k][0].y, l[k][2].y, 1.08); });
      const nLo = y + minBase, d = nLo - lo; if (!(d > 0) || !(hi > lo)) return;
      const nHi = Math.max(hi, nLo + Math.max(2.5, (hi - lo) * 0.55)), f = (nHi - nLo) / (hi - lo);
      const tr = trunks[ti], up = dir.set(0, 1, 0).applyQuaternion(tr[1]), lx = up.x / up.y, lz = up.z / up.y;
      tr[2].y += d / Math.max(0.9, up.y);
      const ny = py => nHi - (hi - py) * f;
      const move = (p, s) => { const dy = ny(p.y) - p.y; p.x += dy * lx; p.z += dy * lz; p.y += dy; s.y *= f; };
      for (let k = t.b0; k < blobs.length; k++) move(blobs[k][0], blobs[k][2]);
      clumps.forEach((l, v) => { for (let k = t.c0[v]; k < l.length; k++) move(l[k][0], l[k][2]); });
      for (let k = t.l0; k < limbs.length; k++) {
        const L = limbs[k], a = L[4];
        L[0].x += d * lx; L[0].z += d * lz; L[0].y += d;
        if (!a) continue;
        const ey = ny(a[1]), dyA = ey - a[1];
        dir.set(a[0] + dyA * lx, ey, a[2] + dyA * lz).sub(L[0]);
        const len = dir.length() * a[3]; if (len < 0.4) continue;
        L[1].setFromUnitVectors(UP, dir.normalize()); L[2].y = len;
      }
      const dy = ny(t.y) - t.y; t.x += dy * lx; t.z += dy * lz; t.y += dy; lifted.n++; lifted.m += d;
    };
    const done = () => { t.tn = trunks.length - t.t0; t.bn = blobs.length - t.b0; t.cn = clumps.map((l, v) => l.length - t.c0[v]); t.ln = limbs.length - t.l0; t.fn = fronds.length - t.f0; };

    if (form === "palm" || form === "conifer") t.straight = true;
    if (form === "palm") {
      // A slim grey trunk to the crown, and two heads of drooping fronds at its top (the crown's photo radius is
      // the fronds' reach).
      const rT = Math.min(0.24, 0.12 + H * 0.005), Ht = Math.max(2, H - R * 0.25);
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      t.x = top.x; t.y = top.y; t.z = top.z;
      blobs.push([top.clone(), rs() * 6.3, new THREE.Vector3(R * 0.8, R * 0.35, R * 0.8), tint]);
      if (!low) {
        const spin = new THREE.Quaternion().setFromAxisAngle(UP, rs() * 6.3);
        fronds.push([top.clone(), spin, new THREE.Vector3(R, R, R), tint]);
        fronds.push([top.clone().add(new THREE.Vector3(0, R * 0.12, 0)), spin.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, 0.26)),
          new THREE.Vector3(R * 0.72, R * 0.9, R * 0.72), tint.clone().offsetHSL(0, 0, 0.04)]);
        limbs.push([top.clone().add(new THREE.Vector3(0, -R * 0.35, 0)), q, new THREE.Vector3(rT * 1.15, R * 0.4, rT * 1.15), tint.clone().offsetHSL(0, -0.1, -0.06)]);   // the green crownshaft
      }
      return done();
    }

    if (form === "conifer") {
      // Hoop, bunya and kauri pines: a straight trunk nearly to the top and tiers of foliage up it, widest low down.
      // Over a street the lowest tier starts high enough to clear it (minBase), as other crowns are lifted.
      const Rc = drawnRadius(form, H, R), rT = Math.min(0.6, 0.08 + H * 0.012), Ht = H * 0.94, rcMax = Math.max(0.7, Rc * 0.6);
      const u0 = Math.min(0.8, Math.max(0.3, (minBase + rcMax * 0.7) / Ht));
      const ti = trunks.length;
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      const mid = foot.clone().lerp(top, (u0 + 1) / 2 + 0.02);
      t.x = mid.x; t.y = mid.y; t.z = mid.z;
      blobs.push([mid, rs() * 6.3, new THREE.Vector3(Rc * 0.75, Ht * (1 - u0) * 0.52, Rc * 0.75), tint]);
      if (!low) {
        const nt = Math.max(4, Math.min(10, Math.round(H * (1 - u0) / 2.3))), a0 = rs() * 6.3;
        for (let i = 0; i < nt; i++) {
          const u = u0 + (1 - u0) * i / (nt - 1), at = foot.clone().lerp(top, u), rr = Rc * (1.05 - 0.8 * (i / (nt - 1)));
          const m = i === nt - 1 ? 1 : 4, rc = Math.max(0.7, rr * 0.5);
          for (let j = 0; j < m; j++) {
            const ang = a0 + i * 1.1 + j * Math.PI * 2 / m + (rs() - 0.5) * 0.8, rho = m === 1 ? 0 : rr * (0.45 + rs() * 0.25);
            put(at.x + Math.cos(ang) * rho, at.y + (rs() - 0.5) * H * 0.04, at.z + Math.sin(ang) * rho, rc * (0.8 + rs() * 0.4), 0.6, i > nt / 2 ? 0.02 : -0.03);
            if (m > 1 && j === 0) limb(at, at.x + Math.cos(ang) * rho, at.y + 0.3, at.z + Math.sin(ang) * rho, rT * 0.4, 1);
          }
        }
      }
      lift(ti);
      return done();
    }

    if (isNarrow(form, H, R)) {
      // A tall narrow broadleaf: a crown down the upper half or more of the trunk, in layers of clumps round it,
      // widest a little below its middle and narrowing to the top ("column": dense, a brush box or lilly pilly) or
      // open and ragged with gaps and more limbs showing (eucalypts). From afar one tall blob, not a ball on a pole.
      const euc = form === "eucalypt", Rc = drawnRadius(form, H, R), y1 = y + H;
      let y0 = Math.max(y + H * (euc ? 0.42 : 0.34), y + minBase);
      if (y1 - y0 < 2.5) y0 = y1 - 2.5;                                  // lift() below makes room over a street
      const depth = y1 - y0, rT = Math.min(0.5, 0.05 + H * (euc ? 0.0105 : 0.009));
      const Ht = y0 - y + depth * (euc ? 0.6 : 0.5), ti = trunks.length;
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      // The crown's axis: from the trunk at the crown's foot up along the trunk's line to the top, ending a little
      // toward where the photo saw the crown; its clumps on that side reach farther out (the spread).
      const base = new THREE.Vector3(0, y0 - foot.y, 0).applyQuaternion(q).add(foot);
      const along = dir.set(0, 1, 0).applyQuaternion(q), ax = foot.x + along.x / along.y * (y1 - foot.y), az = foot.z + along.z / along.y * (y1 - foot.y);
      spread(ax, az, Rc, NSIDE, NSPREAD);
      const apex = new THREE.Vector3(sp.x, y1, sp.z);
      const axis = u => base.clone().lerp(apex, u);
      const mid = axis(0.46);
      t.x = mid.x; t.y = mid.y; t.z = mid.z;
      const rb = blobTurn(rs() * 6.3), wb = Rc * (euc ? 0.85 : 0.95);
      blobs.push([mid.clone().add(new THREE.Vector3(sp.sx * 0.4, 0, sp.sz * 0.4)), rb, new THREE.Vector3(wb + sp.s * 0.4, depth * 0.5, wb), tint]);
      if (low) { lift(ti); return done(); }
      // Layers of upright clumps (taller than wide) that overlap the layer above and below, so the crown reads as one
      // leafy mass with a lumpy edge rather than a stack of discs; eucalypts' clumps stand farther out, with gaps.
      const prof = u => euc ? 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, 0.2 + 0.8 * u)) : 0.7 + 0.3 * Math.sin(Math.PI * Math.min(1, 0.3 + 0.78 * u));
      const nt = Math.max(3, Math.min(8, Math.round(depth / (Rc * (euc ? 1 : 0.85))))), a0 = rs() * 6.3, vs = euc ? 1 : 1.2;
      for (let i = 0; i < nt; i++) {
        const u = (i + 0.5) / nt, at = axis(u), p = prof(u), last = i === nt - 1;
        const m = last ? 2 : euc ? 2 + (rs() < 0.5 ? 1 : 0) : 3;
        for (let j = 0; j < m; j++) {
          const ang = a0 + i * 2.1 + j * Math.PI * 2 / m + (rs() - 0.5) * (euc ? 1.2 : 0.7);
          const rho = Rc * p * (last ? 0.2 : euc ? 0.38 + rs() * 0.24 : 0.26 + rs() * 0.14);
          const rc = Math.max(0.6, Rc * p * (euc ? 0.56 + rs() * 0.14 : 0.66 + rs() * 0.1) * (last ? 0.85 : 1));
          // Alternate clumps sit half a layer up or down, so the layers don't pinch in between (a stack of balls).
          let py = at.y + ((j % 2) - 0.5) * depth / nt * 0.5 + (rs() - 0.5) * depth / nt * (euc ? 0.4 : 0.2);
          py = Math.min(Math.max(py, y0 + rc * vs * 1.1), y1 - rc * vs * 0.7);
          const e = facing(Math.cos(ang), Math.sin(ang));
          const px = at.x + Math.cos(ang) * rho + sp.sx * e, pz = at.z + Math.sin(ang) * rho + sp.sz * e;
          put(px, py, pz, rc, vs, -0.05 + 0.08 * u);
          // Short limbs from the trunk out to the layers (every clump on eucalypts, one a layer on the rest).
          if (!last && (euc || j === 0)) { const from = axis(Math.max(0, u - 0.5 / nt)); limb(from, px, py, pz, rT * (euc ? 0.4 : 0.32), 0.7); }
        }
      }
      limb(top, apex.x, y1 - depth * 0.15, apex.z, rT * 0.45, 0.8);                // the leader up the middle
      lift(ti);
      return done();
    }

    // Broadleaf trees: a trunk into the crown's lower part, limbs and a crown of clumps.
    const fig = form === "fig", euc = form === "eucalypt", umb = form === "umbrella";
    // A tall tree with a narrow photo crown (squeezed between neighbours, or a slender tree) carries its leaves
    // down a longer crown, not on a small ball at the top of a bare pole.
    sy = Math.max(sy, Math.min(1.6, 0.2 * H / R));
    const cy = y + H - R * sy * 0.95;                                 // the crown's centre
    const rT = fig ? Math.min(1.2, 0.2 + H * 0.028) : Math.min(0.5, 0.05 + H * 0.0085);   // 10 m: 0.3 m across at chest height
    const Ht = Math.max(1.2, cy - y - R * sy * (fig ? 0.55 : 0.3));
    const ti = trunks.length;
    trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
    top.set(0, Ht, 0).applyQuaternion(q).add(foot);
    // The crown over the trunk's top, a little toward where the photo saw it, spreading out on that side.
    spread(top.x, top.z, R, SIDE, SPREAD);
    const sx = sp.sx, sz = sp.sz, ss = sp.s;
    cx = sp.x; cz = sp.z;
    t.x = cx; t.z = cz; t.y = cy;
    // From afar: one blob, and a second lower one on broad crowns.
    const rb = blobTurn(rs() * 6.3);
    blobs.push([new THREE.Vector3(cx + sx * 0.45, cy + R * sy * 0.05, cz + sz * 0.45), rb, new THREE.Vector3(R + ss * 0.5, R * sy, R), tint]);
    if (R > 3.5) {
      const a = rs() * Math.PI * 2;
      blobs.push([new THREE.Vector3(cx + Math.cos(a) * R * 0.45, cy - R * sy * 0.55, cz + Math.sin(a) * R * 0.45), rs() * 6.3, new THREE.Vector3(R * 0.7, R * 0.7 * sy, R * 0.7), tint.clone().offsetHSL(0, 0, -0.035)]);
    }
    if (low) { lift(ti); return done(); }
    // Near: a crowning clump over the middle, then a ring round it, rising and falling. Figs carry more, lower
    // and denser; eucalypts fewer, smaller and spread with gaps between.
    const n = fig ? Math.max(7, Math.min(12, Math.round(4 + R * 0.8))) : euc ? Math.max(5, Math.min(8, Math.round(3 + R * 0.7))) : Math.max(4, Math.min(8, Math.round(3 + R * 0.55)));
    const rc0 = R * (euc ? 0.42 : fig ? 0.4 : n > 6 ? 0.46 : 0.52), a0 = rs() * 6.3;
    const vs = (umb ? 0.62 : fig ? 0.7 : euc ? 0.62 : 0.78 + Math.min(sy, 0.72) * 0.25) * Math.max(1, Math.min(1.8, sy / 0.72));
    put(cx, cy + R * sy * (umb ? 0.12 : 0.25), cz, Math.max(0.9, R * (euc ? 0.42 : 0.58)), vs, 0.03);
    const ends = [];
    for (let k = 1; k < n; k++) {
      const ang = a0 + k * Math.PI * 2 / (n - 1) + (rs() - 0.5) * (euc ? 1 : 0.6), rc = rc0 * (0.85 + rs() * 0.3);
      const rho = (R - rc * 0.9) * (euc ? 0.9 + rs() * 0.35 : 0.85 + rs() * 0.25);
      const h = (rs() - (fig ? 0.62 : 0.55)) * R * sy * (umb ? 0.3 : euc ? 1.1 : 0.75);
      const e = facing(Math.cos(ang), Math.sin(ang));
      const px = cx + Math.cos(ang) * rho + sx * e, py = cy + h - ss * e * 0.12, pz = cz + Math.sin(ang) * rho + sz * e;
      put(px, py, pz, rc * (1 + 0.12 * e * ss / R), vs, h > 0 ? 0.025 : -0.045);
      if (euc || fig || k % 2 || n < 6) ends.push([px, py, pz]);
    }
    // A crown spreading far to one side: one or two more clumps out there, filling the reach, on limbs of their own
    // from lower on the trunk (the long limbs a street tree throws out over the road).
    const reach = [];
    if (ss > 0.25 * R) {
      const m = ss > 0.6 * R ? 2 : 1, a = Math.atan2(sz, sx);
      for (let j = 0; j < m; j++) {
        const ang = a + (m === 1 ? 0 : j ? 0.5 : -0.5) + (rx() - 0.5) * 0.3, rho = R * 0.5 + ss * (0.8 + rx() * 0.15);
        const rc = rc0 * (0.9 + rx() * 0.2), py = cy - R * sy * (0.1 + rx() * 0.15);
        const px = cx + Math.cos(ang) * rho, pz = cz + Math.sin(ang) * rho;
        put(px, py, pz, rc, vs, -0.02, 0, rx);
        reach.push([px, py, pz]);
      }
    }
    // Main limbs from high on the trunk out toward the clumps and a leader up the middle; hidden in the leaves
    // from outside, seen from under the crown. Eucalypts fork lower and show more of them.
    ends.length = Math.min(ends.length, fig || euc ? 6 : 4);
    ends.push([cx, cy + R * sy * 0.2, cz]);
    const from = foot.clone().lerp(top, euc ? 0.72 : 0.86);
    for (const [ex, ey, ez] of ends) limb(from, ex, ey, ez, rT * (fig ? 0.45 : euc ? 0.42 : 0.6), euc ? 0.55 : 0.6);
    const fork = foot.clone().lerp(top, 0.7);
    for (const [ex, ey, ez] of reach) limb(fork, ex, ey, ez, rT * 0.5, 0.8);
    lift(ti);
    // A fig's buttress roots: short flattened spurs from the foot, running out and down.
    if (fig) {
      const nr = 4 + Math.floor(rs() * 3), b0 = rs() * 6.3;
      for (let i = 0; i < nr; i++) {
        const ang = b0 + i * Math.PI * 2 / nr + (rs() - 0.5) * 0.5, L = rT * (2.2 + rs() * 1.6);
        dir.set(Math.cos(ang), -0.42, Math.sin(ang)).normalize();
        limbs.push([foot.clone().add(new THREE.Vector3(0, L * 0.42, 0)), new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(rT * 0.38, L, rT * 0.38), bark]);
      }
    }
    done();
  }

  let lod = null;
  function meshes(instanced, std) {
    const bark = std({ roughness: 0.95 }), crowns = std({ roughness: 0.9 }), near = blobGeometry(11, low ? 1 : 2);
    const far = m => { m.layers.set(FAR_LAYER); return m; };
    const tsrc = pack(trunks), bsrc = pack(blobs);
    lod = {
      trunk: { mesh: lodMesh(trunkGeometry(low ? 5 : 8), bark, trunks.length), src: tsrc },
      trunkFar: { mesh: far(lodMesh(farTrunkGeometry(), bark, trunks.length)), src: tsrc },
      blob: { mesh: lodMesh(near, crowns, blobs.length), src: bsrc },
      blob1: low ? null : { mesh: far(lodMesh(blobLike(near, 1), crowns, blobs.length)), src: bsrc },
      blob0: { mesh: far(lodMesh(blobLike(near, 0), crowns, blobs.length)), src: bsrc },
      limb: null, frond: null, clump: [], fine: [], card: [],
      near: new Uint8Array(trees.length), last: null, first: true,
    };
    const out = [lod.trunk.mesh, lod.trunkFar.mesh, lod.blob.mesh, lod.blob0.mesh];
    if (low) return out;
    out.push(lod.blob1.mesh);
    const leaves = std({ roughness: 0.88 });
    // Lighter and darker patches of leaves across each clump, from a noise taken at the clump's corners (per
    // vertex: per pixel it cost a third of the frame in the Botanic Gardens).
    const dapple = varying(float(1).add(mx_noise_float(positionWorld.mul(0.9)).mul(0.2)));
    leaves.colorNode = vec3(dapple);
    // Leaf cards: the canvas's leaves times the crown's colour (the instance colour), cut out where the canvas is
    // clear; the cut rises with distance from the camera, so cards thin away between 50 and 85 m.
    const cards = std({ roughness: 0.82 }), tc = texture(leafTexture(), uv());
    cards.colorNode = tc.rgb.mul(dapple).mul(1.22);
    cards.maskNode = tc.a.greaterThan(mix(float(0.42), float(1.01), smoothstep(50, 85, distance(positionWorld, uEye))));
    const packs = clumps.map(l => pack(l));
    Object.assign(lod, {
      limb: { mesh: lodMesh(limbGeometry(5), bark, limbs.length), src: pack(limbs) },
      clump: clumps.map((l, v) => ({ mesh: lodMesh(clumpGeometry(11 + v * 12, 1), leaves, l.length), src: packs[v] })),
      fine: clumps.map((l, v) => ({ mesh: lodMesh(clumpGeometry(11 + v * 12, 2, 0.86), leaves, l.length), src: packs[v] })),
      card: clumps.map((l, v) => ({ mesh: lodMesh(cardGeometry(11 + v * 12, 72), cards, l.length), src: packs[v] })),
      frond: { mesh: lodMesh(frondGeometry(31), std({ roughness: 0.8, side: THREE.DoubleSide }), fronds.length), src: pack(fronds) },
    });
    out.push(lod.limb.mesh, lod.frond.mesh, ...lod.clump.map(c => c.mesh), ...lod.fine.map(c => c.mesh), ...lod.card.map(c => c.mesh));
    return out;
  }

  // Each frame, with the camera's position: swap clumps in and blobs out round it, and finer clumps with leaf
  // cards in close by.
  // settled false (the camera moving fast): wait for it to settle, unless it has gone 100 m.
  // Bands (lod.near): 4 within CLOSE, 3 within NEAR, 2 within FAR1, 1 within FAR2, 0 beyond (phones: 2 or 0).
  // A camera high over the map moves farther before the bands are looked at again (5% of its height, up to 80 m).
  function update(p, settled = true) {
    uEye.value.copy(p);
    const move = Math.max(MOVE, Math.min(80, (p.y - 30) * 0.05)), lite = isLite();
    if (lod && lod.lite !== lite) { lod.lite = lite; lod.last = null; }   // the lite level: no leaf cards (band 4 drawn as 3)
    if (!lod || (lod.last && lod.last.distanceToSquared(p) < (settled ? move * move : 1e4))) return;
    const t0 = performance.now();
    lod.last = p.clone();
    let changed = lod.first;
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i], dx = t.x - p.x, dy = t.y - p.y, dz = t.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
      let nr = d2 < CLOSE * CLOSE ? 4 : d2 < NEAR * NEAR ? 3 : d2 < FAR1 * FAR1 ? 2 : d2 < FAR2 * FAR2 ? 1 : 0;
      if (low) nr = nr >= 2 ? 2 : 0;
      else if (lite && nr === 4) nr = 3;
      if (nr !== lod.near[i]) { lod.near[i] = nr; changed = true; }
    }
    if (!changed) return;
    lod.first = false;
    const parts = [lod.trunk, lod.trunkFar, lod.blob, lod.blob1, lod.blob0, lod.limb, lod.frond, ...lod.clump, ...lod.fine, ...lod.card].filter(Boolean);
    for (const q of parts) q.n = 0;
    const copy = (q, a, n) => {
      if (!n) return;
      q.mesh.instanceMatrix.array.set(q.src.M.subarray(a * 16, (a + n) * 16), q.n * 16);
      q.mesh.instanceColor.array.set(q.src.C.subarray(a * 3, (a + n) * 3), q.n * 3);
      q.n += n;
    };
    trees.forEach((t, i) => {
      const b = lod.near[i];
      copy(b >= 2 ? lod.trunk : lod.trunkFar, t.t0, t.tn);
      if (b < 3) { copy(b === 2 ? lod.blob : b === 1 ? lod.blob1 : lod.blob0, t.b0, t.bn); return; }
      copy(lod.limb, t.l0, t.ln);
      copy(lod.frond, t.f0, t.fn);
      const close = b === 4;
      (close ? lod.fine : lod.clump).forEach((q, v) => copy(q, t.c0[v], t.cn[v]));
      if (close) lod.card.forEach((q, v) => copy(q, t.c0[v], t.cn[v]));
    });
    // Send only the instances in use: the buffers are sized for every tree (44k clumps), and sending them whole
    // put about 19 MB on the GPU in one frame, a 100 ms stall during flights.
    for (const q of parts) {
      q.mesh.count = q.n;
      if (!q.n) continue;
      sendFirst(q.mesh.instanceMatrix, q.n); sendFirst(q.mesh.instanceColor, q.n);
    }
    lod.ms = performance.now() - t0;
  }
  // For console checks: how many crowns were lifted (and by how much in all), and instances drawn per part.
  // How far the lowest leaves of crowns that must clear a street (minBase; not palms) stand above that clearance:
  // the worst, and how many fall short by over 5 cm (blobs as drawn from afar, clumps near).
  const clearance = () => {
    let worst = Infinity, short = 0, n = 0;
    trees.forEach(t => {
      if (t.need == null) return;
      let lo = Infinity;
      for (let k = t.b0; k < t.b0 + t.bn; k++) lo = Math.min(lo, blobs[k][0].y - blobs[k][2].y);
      clumps.forEach((l, v) => { for (let k = t.c0[v]; k < t.c0[v] + t.cn[v]; k++) lo = Math.min(lo, l[k][0].y - l[k][2].y); });
      const d = lo - t.need; n++; worst = Math.min(worst, d); if (d < -0.05) short++;
    });
    return { over: n, worst: +worst.toFixed(2), short };
  };
  // Trunk leans: how many trunks lean past 4, 6, 8, 10, 12, 15 and 20 degrees, and the most.
  const leans = () => {
    const at = [4, 6, 8, 10, 12, 15, 20], n = at.map(() => 0); let max = 0;
    for (const [, q] of trunks) {
      const a = Math.acos(Math.min(1, dir.set(0, 1, 0).applyQuaternion(q).y)) * 180 / Math.PI;
      max = Math.max(max, a); at.forEach((d, k) => { if (a > d) n[k]++; });
    }
    // The whole tree: the angle from the trunk's foot to the middle of its crown (palms and conifers left out).
    const cn = at.map(() => 0); let cmax = 0;
    for (const t of trees) {
      if (t.straight) continue;
      if (t.y - t.fy < 1) continue;                // small trees on a slope
      const a = Math.atan2(Math.hypot(t.x - t.fx, t.z - t.fz), t.y - t.fy) * 180 / Math.PI;
      cmax = Math.max(cmax, a); at.forEach((d, k) => { if (a > d) cn[k]++; });
    }
    return { trunks: trunks.length, max: +max.toFixed(1), over: Object.fromEntries(at.map((d, k) => [d, n[k]])),
      crownMax: +cmax.toFixed(1), crownOver: Object.fromEntries(at.map((d, k) => [d, cn[k]])) };
  };
  const state = () => ({ trees: trees.length, leans: leans(), lifted: lifted.n, liftedM: +lifted.m.toFixed(1), rebuildMs: lod?.ms, clearance: clearance(),
    close: lod ? lod.near.reduce((a, v) => a + (v === 4), 0) : 0, mid: lod ? lod.near.reduce((a, v) => a + (v === 3), 0) : 0,
    bands: lod ? [0, 1, 2, 3, 4].map(b => lod.near.reduce((a, v) => a + (v === b), 0)) : null,
    cards: lod ? lod.card.reduce((a, q) => a + q.mesh.count, 0) : 0, clumps: lod ? lod.clump.reduce((a, q) => a + q.mesh.count, 0) : 0 });
  return { add, meshes, update, state };
}
