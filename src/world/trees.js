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
  const trunks = [], blobs = [], limbs = [], fronds = [], clumps = Array.from({ length: V }, () => []), trees = [];
  const top = new THREE.Vector3(), foot = new THREE.Vector3(), dir = new THREE.Vector3();

  // Base (x, y, z) on the ground, `lean` the trunk's rotation (a number: a turn about the vertical), height H,
  // crown radius R and squash sy, crown centre (cx, cz), leaf tint, bark colour; flat for umbrella crowns. `form`
  // picks the tree's build (props.js decides it from the crown's measured shape): round (the default), umbrella,
  // fig (a buttressed trunk under a broad low dome), eucalypt (a pale trunk under an open, scattered crown),
  // palm (a slim trunk and a head of fronds) or conifer (a straight trunk to the top, with tiers of foliage).
  function add({ x, y, z, lean, H, R, sy, cx, cz, tint, bark, flat = false, form = flat ? "umbrella" : "round" }) {
    const q = typeof lean === "number" ? new THREE.Quaternion().setFromAxisAngle(UP, lean) : lean.clone();
    foot.set(x, y - 0.15, z);
    const t = { x: cx, y: y + H * 0.6, z: cz, b0: blobs.length, c0: clumps.map(l => l.length), l0: limbs.length, f0: fronds.length };
    trees.push(t);
    const put = (px, py, pz, rc, vs, dl, hue = 0) => {
      clumps[Math.floor(rs() * V)].push([new THREE.Vector3(px, py, pz), rs() * 6.3, new THREE.Vector3(rc, rc * vs, rc),
        tint.clone().offsetHSL(hue + (rs() - 0.5) * 0.025, 0, dl + (rs() - 0.5) * 0.04)]);
    };
    const limb = (from, ex, ey, ez, r, k = 0.72) => {
      dir.set(ex, ey, ez).sub(from);
      const L = dir.length() * k; if (L < 0.4) return;
      dir.normalize();
      limbs.push([from.clone(), new THREE.Quaternion().setFromUnitVectors(UP, dir), new THREE.Vector3(r, L, r), bark]);
    };
    const done = () => { t.bn = blobs.length - t.b0; t.cn = clumps.map((l, v) => l.length - t.c0[v]); t.ln = limbs.length - t.l0; t.fn = fronds.length - t.f0; };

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
      const rT = Math.min(0.6, 0.08 + H * 0.012), Ht = H * 0.94;
      trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
      top.set(0, Ht, 0).applyQuaternion(q).add(foot);
      const mid = foot.clone().lerp(top, 0.62);
      t.x = mid.x; t.y = mid.y; t.z = mid.z;
      blobs.push([mid, rs() * 6.3, new THREE.Vector3(R * 0.75, H * 0.36, R * 0.75), tint]);
      if (!low) {
        const nt = Math.max(4, Math.min(9, Math.round(H / 4))), a0 = rs() * 6.3;
        for (let i = 0; i < nt; i++) {
          const u = 0.3 + 0.7 * i / (nt - 1), at = foot.clone().lerp(top, u), rr = R * (1.05 - 0.8 * (i / (nt - 1)));
          const m = i === nt - 1 ? 1 : 4, rc = Math.max(0.7, rr * 0.5);
          for (let j = 0; j < m; j++) {
            const ang = a0 + i * 1.1 + j * Math.PI * 2 / m + (rs() - 0.5) * 0.8, rho = m === 1 ? 0 : rr * (0.45 + rs() * 0.25);
            put(at.x + Math.cos(ang) * rho, at.y + (rs() - 0.5) * H * 0.06, at.z + Math.sin(ang) * rho, rc * (0.8 + rs() * 0.4), 0.6, i > nt / 2 ? 0.02 : -0.03);
            if (m > 1 && j === 0) limb(at, at.x + Math.cos(ang) * rho, at.y + 0.3, at.z + Math.sin(ang) * rho, rT * 0.4, 1);
          }
        }
      }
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
    trunks.push([foot.clone(), q, new THREE.Vector3(rT, Ht, rT), bark]);
    top.set(0, Ht, 0).applyQuaternion(q).add(foot);
    t.y = cy;
    // From afar: one blob, and a second lower one on broad crowns.
    blobs.push([new THREE.Vector3(cx, cy + R * sy * 0.05, cz), rs() * 6.3, new THREE.Vector3(R, R * sy, R), tint]);
    if (R > 3.5) {
      const a = rs() * Math.PI * 2;
      blobs.push([new THREE.Vector3(cx + Math.cos(a) * R * 0.45, cy - R * sy * 0.55, cz + Math.sin(a) * R * 0.45), rs() * 6.3, new THREE.Vector3(R * 0.7, R * 0.7 * sy, R * 0.7), tint.clone().offsetHSL(0, 0, -0.035)]);
    }
    if (low) return done();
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
      const px = cx + Math.cos(ang) * rho, py = cy + h, pz = cz + Math.sin(ang) * rho;
      put(px, py, pz, rc, vs, h > 0 ? 0.025 : -0.045);
      if (euc || fig || k % 2 || n < 6) ends.push([px, py, pz]);
    }
    // Main limbs from high on the trunk out toward the clumps and a leader up the middle; hidden in the leaves
    // from outside, seen from under the crown. Eucalypts fork lower and show more of them.
    ends.length = Math.min(ends.length, fig || euc ? 6 : 4);
    ends.push([cx, cy + R * sy * 0.2, cz]);
    const from = foot.clone().lerp(top, euc ? 0.72 : 0.86);
    for (const [ex, ey, ez] of ends) limb(from, ex, ey, ez, rT * (fig ? 0.45 : euc ? 0.42 : 0.62), euc ? 0.62 : 0.72);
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
      frond: { mesh: lodMesh(frondGeometry(31), std({ roughness: 0.8, side: THREE.DoubleSide }), fronds.length), src: pack(fronds) },
      near: new Uint8Array(trees.length), last: null, first: true,
    };
    out.push(lod.blob.mesh, lod.limb.mesh, lod.frond.mesh, ...lod.clump.map(c => c.mesh));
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
    const parts = [lod.blob, lod.limb, lod.frond, ...lod.clump];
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
      copy(lod.frond, t.f0, t.fn);
      lod.clump.forEach((q, v) => copy(q, t.c0[v], t.cn[v]));
    });
    for (const q of parts) {
      q.mesh.count = q.n;
      q.mesh.instanceMatrix.needsUpdate = true; q.mesh.instanceColor.needsUpdate = true;
    }
  }
  return { add, meshes, update };
}
