// Trees from a few instanced parts: a tapered trunk with a flared foot, a few main limbs reaching into the crown,
// and a crown of several smaller leaf clumps instead of one or two big blobs (which read as huge flat facets from
// underneath). Clumps sit round the crown's centre, upper ones a little lighter and lower ones darker, each
// faceted lightly (normals bent halfway toward the clump's centre) and dappled lighter and darker across it.
// Trees farther than 230 m from the camera, and all of them on phones (the low tier), keep the older one or two
// blobs over the slimmer trunk.
// The crown's centre, size and colour come from the caller (props.js: the photo survey, or a tree type).
import * as THREE from "three/webgpu";
import { positionWorld, vec3, float, varying, mx_noise_float } from "three/tsl";
import { rng } from "./layout.js";

const UP = new THREE.Vector3(0, 1, 0);

// A lumpy clump: an icosahedron with its corners pushed in and out, shaded between flat and round.
function clumpGeometry(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, r = rng(seed), bump = new Map();
  for (let k = 0; k < p.count; k++) {
    const key = `${p.getX(k).toFixed(3)},${p.getY(k).toFixed(3)},${p.getZ(k).toFixed(3)}`;
    if (!bump.has(key)) bump.set(key, 0.8 + r() * 0.38);
    const s = bump.get(key);
    p.setXYZ(k, p.getX(k) * s, p.getY(k) * s, p.getZ(k) * s);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let k = 0; k < n.count; k++) {
    a.fromBufferAttribute(n, k).multiplyScalar(0.45);
    b.fromBufferAttribute(p, k).normalize().multiplyScalar(0.55);
    a.add(b).normalize();
    n.setXYZ(k, a.x, a.y, a.z);
  }
  return g;
}
// Radius 1 at the foot (flared to 1.35), 0.6 at the top; height 1.
const trunkGeometry = seg => new THREE.LatheGeometry([[1.35, -0.02], [1.12, 0.03], [0.92, 0.12], [0.78, 0.4], [0.6, 1]].map(([x, y]) => new THREE.Vector2(x, y)), seg);
const limbGeometry = seg => new THREE.CylinderGeometry(0.4, 1, 1, seg, 1, true).translate(0, 0.5, 0);

// Trees within NEAR of the camera get the clumps and limbs; farther ones keep one or two blobs, as before (all 44k
// clumps in the shadow pass cost about a millisecond a frame). Rebuilt when the camera moves MOVE.
const NEAR = 230, MOVE = 30;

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

// low: the phone tier (blobs only). instanced(geometry, material, items) and std(options) come from props.js.
export function treeMaker(low) {
  const rs = rng(90210), V = 3;                     // its own random stream, so props.js's draws don't shift
  const trunks = [], blobs = [], limbs = [], clumps = Array.from({ length: V }, () => []), trees = [];
  const top = new THREE.Vector3(), foot = new THREE.Vector3(), dir = new THREE.Vector3();

  // Base (x, y, z) on the ground, `lean` the trunk's rotation (a number: a turn about the vertical), height H,
  // crown radius R and squash sy, crown centre (cx, cz), leaf tint, bark colour; flat for umbrella crowns.
  function add({ x, y, z, lean, H, R, sy, cx, cz, tint, bark, flat = false }) {
    const q = typeof lean === "number" ? new THREE.Quaternion().setFromAxisAngle(UP, lean) : lean.clone();
    const cy = y + H - R * sy * 0.95;                                 // the crown's centre
    const rT = Math.min(0.5, 0.05 + H * 0.0085);                     // 10 m: 0.3 m across at chest height
    const Ht = Math.max(1.2, cy - y - R * sy * 0.3);                  // into the crown's lower part
    trunks.push([new THREE.Vector3(x, y - 0.15, z), q, new THREE.Vector3(rT, Ht, rT), bark]);
    top.set(0, Ht, 0).applyQuaternion(q).add(foot.set(x, y - 0.15, z));
    const t = { x: cx, y: cy, z: cz, b0: blobs.length, c0: clumps.map(l => l.length), l0: limbs.length };
    trees.push(t);
    // From afar: one blob, and a second lower one on broad crowns.
    blobs.push([new THREE.Vector3(cx, cy + R * sy * 0.05, cz), rs() * 6.3, new THREE.Vector3(R, R * sy, R), tint]);
    if (R > 3.5) {
      const a = rs() * Math.PI * 2;
      blobs.push([new THREE.Vector3(cx + Math.cos(a) * R * 0.45, cy - R * sy * 0.55, cz + Math.sin(a) * R * 0.45), rs() * 6.3, new THREE.Vector3(R * 0.7, R * 0.7 * sy, R * 0.7), tint.clone().offsetHSL(0, 0, -0.035)]);
    }
    t.bn = blobs.length - t.b0;
    if (low) return;
    // Near: a crowning clump over the middle, then a ring round it, rising and falling.
    const n = Math.max(4, Math.min(8, Math.round(3 + R * 0.55))), rc0 = R * (n > 6 ? 0.46 : 0.52), a0 = rs() * 6.3;
    const vs = flat ? 0.62 : 0.78 + sy * 0.25;
    const put = (px, py, pz, rc, dl) => {
      clumps[Math.floor(rs() * V)].push([new THREE.Vector3(px, py, pz), rs() * 6.3, new THREE.Vector3(rc, rc * vs, rc),
        tint.clone().offsetHSL((rs() - 0.5) * 0.025, 0, dl + (rs() - 0.5) * 0.04)]);
    };
    put(cx, cy + R * sy * (flat ? 0.12 : 0.25), cz, R * 0.58, 0.03);
    const ends = [];
    for (let k = 1; k < n; k++) {
      const ang = a0 + k * Math.PI * 2 / (n - 1) + (rs() - 0.5) * 0.6, rc = rc0 * (0.85 + rs() * 0.3);
      const rho = (R - rc * 0.9) * (0.85 + rs() * 0.25), h = (rs() - 0.55) * R * sy * (flat ? 0.3 : 0.75);
      const px = cx + Math.cos(ang) * rho, py = cy + h, pz = cz + Math.sin(ang) * rho;
      put(px, py, pz, rc, h > 0 ? 0.025 : -0.045);
      if (k % 2 || n < 6) ends.push([px, py, pz]);
    }
    // Main limbs from high on the trunk out toward the clumps (at most four) and a leader up the middle; hidden
    // in the leaves from outside, seen from under the crown.
    ends.length = Math.min(ends.length, 4);
    ends.push([cx, cy + R * sy * 0.2, cz]);
    const from = foot.clone().lerp(top, 0.86);
    for (const [ex, ey, ez] of ends) {
      dir.set(ex, ey, ez).sub(from);
      const L = dir.length() * 0.72;
      if (L < 0.5) continue;
      dir.normalize();
      limbs.push([from.clone(), new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(rT * 0.62, L, rT * 0.62), bark]);
    }
    t.cn = clumps.map((l, v) => l.length - t.c0[v]); t.ln = limbs.length - t.l0;
  }

  let lod = null;
  function meshes(instanced, std) {
    const out = [instanced(trunkGeometry(low ? 5 : 8), std({ roughness: 0.95 }), trunks)];
    const crowns = std({ roughness: 0.9 });
    if (low) { out.push(instanced(clumpGeometry(11, 1), crowns, blobs)); return out; }
    const leaves = std({ roughness: 0.88 });
    // Lighter and darker patches of leaves across each clump, from a noise taken at the clump's corners (per
    // vertex: per pixel it cost a third of the frame in the Botanic Gardens).
    leaves.colorNode = varying(vec3(float(1).add(mx_noise_float(positionWorld.mul(0.9)).mul(0.2))));
    lod = {
      blob: { mesh: lodMesh(clumpGeometry(11, 2), crowns, blobs.length), src: pack(blobs) },
      limb: { mesh: lodMesh(limbGeometry(5), std({ roughness: 0.95 }), limbs.length), src: pack(limbs) },
      clump: clumps.map((l, v) => ({ mesh: lodMesh(clumpGeometry(11 + v * 12, 1), leaves, l.length), src: pack(l) })),
      near: new Uint8Array(trees.length), last: null, first: true,
    };
    out.push(lod.blob.mesh, lod.limb.mesh, ...lod.clump.map(c => c.mesh));
    return out;
  }

  // Each frame, with the camera's position: swap clumps in and blobs out round it.
  function update(p) {
    if (!lod || (lod.last && lod.last.distanceToSquared(p) < MOVE * MOVE)) return;
    lod.last = p.clone();
    let changed = lod.first;
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i], dx = t.x - p.x, dy = t.y - p.y, dz = t.z - p.z, nr = dx * dx + dy * dy + dz * dz < NEAR * NEAR ? 1 : 0;
      if (nr !== lod.near[i]) { lod.near[i] = nr; changed = true; }
    }
    if (!changed) return;
    lod.first = false;
    const parts = [lod.blob, lod.limb, ...lod.clump];
    for (const q of parts) q.n = 0;
    const copy = (q, a, n) => {
      if (!n) return;
      q.mesh.instanceMatrix.array.set(q.src.M.subarray(a * 16, (a + n) * 16), q.n * 16);
      q.mesh.instanceColor.array.set(q.src.C.subarray(a * 3, (a + n) * 3), q.n * 3);
      q.n += n;
    };
    trees.forEach((t, i) => {
      if (!lod.near[i]) { copy(lod.blob, t.b0, t.bn); return; }
      copy(lod.limb, t.l0, t.ln);
      lod.clump.forEach((q, v) => copy(q, t.c0[v], t.cn[v]));
    });
    for (const q of parts) {
      q.mesh.count = q.n;
      q.mesh.instanceMatrix.needsUpdate = true; q.mesh.instanceColor.needsUpdate = true;
    }
  }
  return { add, meshes, update };
}
