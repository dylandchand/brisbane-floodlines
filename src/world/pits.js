// Drain inlets and covers at your feet, from Council's stormwater network (pits.json, tools/cbd/pits.mjs): a kerb
// inlet's grate in the channel, the opening in the kerb face over it and the lintel slab on the footpath behind;
// field grates and trench gratings off the road; manhole lids, round cast iron or square concrete. Every piece is a
// flat quad (one instanced mesh per 250 m block) laid on the drawn surface, its pattern drawn in the shader from the
// quad's own uv and the piece's size, so bars and keyholes keep their size in metres. Near the camera only, no
// shadows. Where each piece is comes from Council; the grates' bars, the lids' faces and the lintels' depth are a
// rule (Council's records give the grate size and the lintel's length, not its look). Scenery: the model's pipes
// are drains.json.
import * as THREE from "three/webgpu";
import { siltOver } from "./roadpaint.js";
import { noise2 } from "../water/noise.js";
import { S } from "../sim/solver.js";
import { standAt, KERB } from "./kerb.js";
import { groundAt } from "./layout.js";
import { city } from "./city.js";
import { quality, MIRROR_SKIP } from "../render/engine.js";
import { uRainWet } from "../water/field.js";
import { shelterAt, nightLightAt, lampRGB } from "./nightlight.js";
import { uNight } from "../render/sky.js";
import { hideBeyond, forgetFar } from "./farview.js";
import { blocks } from "./facadeparts.js";
import { vec3, float, uv, attribute, fract, abs, max, min, smoothstep, mix, fwidth, length, atan, select, Fn, vec2, floor, positionWorld } from "three/tsl";

let group = null;
const NEAR = 110, NEAR_LOW = 55;
// Kinds (the `pk` attribute's x): 1 grate with transverse bars, 2 trench grating, 3 round cast iron lid, 4 square
// concrete lid, 5 kerb lintel slab, 6 the opening in the kerb face.
export function buildPits(scene) {
  forgetFar(o => o.userData.far === "pits");
  if (group) { scene.remove(group); group.traverse(o => o.geometry?.dispose()); group = null; }
  const P = city.data?.pits;
  if (S.scene !== "cbd" || !P) return;
  const low = quality === "low";
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const pieces = [];   // { x, z, m: Matrix4, k, L, A }
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  // A flat piece L along (ux, uz) by A across, centred on (x, z), tilted to the drawn surface under it.
  const flat = (x, z, ux, uz, L, A, k, lift = 0.004, surf = standAt) => {
    const vx = -uz, vz = ux;
    const ya = surf(x - ux * L / 2, z - uz * L / 2), yb = surf(x + ux * L / 2, z + uz * L / 2);
    const yc = surf(x - vx * A / 2, z - vz * A / 2), yd = surf(x + vx * A / 2, z + vz * A / 2);
    if (Math.abs(yb - ya) > L * 0.6 || Math.abs(yd - yc) > A * 0.6) return;   // over the edge of a wall or a tunnel's front: no cover stands on end
    const y = Math.max((ya + yb) / 2, (yc + yd) / 2) + lift;
    X.set(ux * L, yb - ya, uz * L); Z.set(vx * A, yd - yc, vz * A); Y.crossVectors(Z, X).normalize();
    pieces.push({ x, z, k, L, A, m: new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(x, y, z) });
  };
  const road = (x, z) => groundAt(x, z);
  // Kerb inlets: n from the road to the footpath, t along the kerb.
  const K = P.kerb || [];
  for (let i = 0; i < K.length; i += 8) {
    const x = K[i] - ox, z = K[i + 1] - oz, nx = K[i + 2], nz = K[i + 3], L = K[i + 4], A = K[i + 5], back = K[i + 6], fwd = K[i + 7];
    const tx = nz, tz = -nx;
    flat(x - nx * (A / 2 + 0.03), z - nz * (A / 2 + 0.03), tx, tz, L, A, 1, 0.004, road);
    const len = back + fwd, mid = (fwd - back) / 2, cx = x + tx * mid, cz = z + tz * mid;
    // The slab and the opening only where the kerb stands (not across a ramp).
    const rise = standAt(x + nx * 0.6, z + nz * 0.6) - groundAt(x + nx * 0.6, z + nz * 0.6);
    if (rise < KERB * 0.6) continue;
    flat(cx + nx * 0.5, cz + nz * 0.5, tx, tz, len, 0.7, 5, 0.002);
    // The opening: a dark band on the kerb face, from 2 cm over the road to 2 cm under the kerb's top.
    const yr = road(cx - nx * 0.05, cz - nz * 0.05), h = rise - 0.04;
    X.set(tx * len, 0, tz * len); Y.set(-nx, 0, -nz); Z.set(0, h, 0);
    pieces.push({ x: cx, z: cz, k: 6, L: len, A: h, m: new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(cx - nx * 0.012, yr + 0.02 + h / 2, cz - nz * 0.012) });
  }
  const F = P.field || [];
  for (let i = 0; i < F.length; i += 7) flat(F[i] - ox, F[i + 1] - oz, F[i + 2], F[i + 3], F[i + 4], F[i + 5], F[i + 6] === 2 ? 2 : 1);
  const Ld = P.lids || [];
  for (let i = 0; i < Ld.length; i += 4) {
    const round = Ld[i + 3] === 1, s = round ? 0.62 : 0.9;
    flat(Ld[i] - ox, Ld[i + 1] - oz, Math.cos(Ld[i + 2]), Math.sin(Ld[i + 2]), s, s, round ? 3 : 4, 0.004);
  }

  group = new THREE.Group(); group.name = "pits";
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = pitMaterial();
  for (const list of blocks(pieces, p => [p.x, p.z], 250)) {
    const g = geo.clone(), a = new Float32Array(list.length * 3);
    list.forEach((p, k) => a.set([p.k, p.L, p.A], 3 * k));
    g.setAttribute("pk", new THREE.InstancedBufferAttribute(a, 3));
    const m = new THREE.InstancedMesh(g, mat, list.length);
    list.forEach((p, k) => m.setMatrixAt(k, p.m));
    m.castShadow = false; m.receiveShadow = !low; m.userData.far = "pits"; m.layers.set(MIRROR_SKIP);
    m.computeBoundingBox(); m.computeBoundingSphere();
    group.add(m); hideBeyond(m, low ? NEAR_LOW : NEAR);
  }
  geo.dispose();
  scene.add(group);
}

function pitMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.1, alphaTest: 0.5 });
  // Drawn after the ground without writing depth: as a thin quad over it, the AO pass read it as a step and drew a
  // speckled halo round every piece.
  m.transparent = true; m.depthWrite = false;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
  const pk = attribute("pk", "vec3"), kind = pk.x, L = pk.y, A = pk.z;
  // Metres across the piece from its middle: q.x along, q.y across.
  const q = uv().sub(0.5).mul(vec2(L, A)), ax = abs(q.x), ay = abs(q.y);
  const fw = max(fwidth(q.x), fwidth(q.y)).max(1e-4);
  const sharp = smoothstep(0.012, 0.03, fw).oneMinus();            // detail fades to its average from afar
  const wet = uRainWet.mul(quality === "low" ? float(1) : shelterAt(positionWorld.xz).oneMinus()).toVar();
  const iron = vec3(0.12, 0.115, 0.105), gap = vec3(0.025, 0.022, 0.02), concrete = vec3(0.47, 0.455, 0.43);
  const lip = (a, b, d) => smoothstep(d - 0.012, d, max(a, b));       // the frame band inside the edge
  const tone = Fn(() => {
    // Grates: an iron frame 4 cm wide, transverse bars 2.6 cm wide every 7.5 cm (Council's "transverse bars"),
    // a dark pit under them.
    const inner = smoothstep(0.035, 0.045, min(L.mul(0.5).sub(ax), A.mul(0.5).sub(ay)));
    const bar = smoothstep(0.30, 0.38, abs(fract(q.x.div(0.075)).sub(0.5))).oneMinus();
    const spine = smoothstep(0.012, 0.02, abs(q.y)).oneMinus().mul(A.greaterThan(0.5).select(float(1), float(0)));
    const grate = mix(iron, mix(gap, iron, max(bar, spine)), inner);
    // Trench grating: narrow slots across, every 3 cm.
    const slot = smoothstep(0.3, 0.42, abs(fract(q.x.div(0.03)).sub(0.5))).oneMinus();
    const trench = mix(iron, mix(gap, iron, slot), inner);
    // A round cast iron lid: a raised rim, a ring of studs, a diamond pattern and the maker's band.
    const r = length(q), th = atan(q.y, q.x);
    const rim = smoothstep(0.27, 0.285, r);
    const dia = abs(fract(q.x.add(q.y).div(0.05)).sub(0.5)).min(abs(fract(q.x.sub(q.y).div(0.05)).sub(0.5)));
    const band = smoothstep(0.004, 0.012, abs(r.sub(0.17))).oneMinus();
    const studs = smoothstep(0.006, 0.012, length(vec2(r.sub(0.23), fract(th.div(Math.PI * 2).mul(16)).sub(0.5).mul(r.mul(Math.PI * 2 / 16))))).oneMinus();
    const lidI = mix(mix(iron.mul(0.85), iron.mul(1.25), smoothstep(0.08, 0.16, dia)), iron.mul(0.6), max(band, studs).max(rim.mul(0.6)));
    // A square concrete lid in a steel frame, a seam down the middle and two keyholes.
    const frame = lip(ax, ay, 0.43);
    const seam = smoothstep(0.002, 0.006, ax).oneMinus();
    const key = smoothstep(0.014, 0.022, length(vec2(ax.sub(0.2), q.y))).oneMinus();
    const lidC = mix(mix(concrete, concrete.mul(0.55), max(seam, key)), iron.mul(1.6), frame);
    // The lintel: a precast slab, a joint each 1.2 m, a darker edge along the kerb.
    const joint = smoothstep(0.003, 0.008, abs(fract(q.x.div(1.2)).sub(0.5)).sub(0.5).abs()).oneMinus();
    const slab = mix(concrete.mul(0.86), concrete.mul(0.62), max(joint, smoothstep(0.3, 0.34, q.y)));
    const c = kind.lessThan(1.5).select(grate, kind.lessThan(2.5).select(trench, kind.lessThan(3.5).select(lidI, kind.lessThan(4.5).select(lidC, kind.lessThan(5.5).select(slab, gap)))));
    // From afar the average of each.
    const avg = kind.lessThan(2.5).select(mix(gap, iron, 0.45), kind.lessThan(3.5).select(iron, kind.lessThan(4.5).select(concrete.mul(0.9), kind.lessThan(5.5).select(concrete.mul(0.84), gap))));
    // In the rain they go as dark as the paving round them (dry concrete lids stood out white on a black street).
    const t = mix(avg, c, sharp).mul(wet.mul(0.45).oneMinus()).toVar(), l = t.dot(vec3(0.2126, 0.7152, 0.0722));
    return mix(t, t.div(l.sub(0.08).max(0).mul(4).add(1)), uNight);      // (pale things toned down after dark, as the ground's paving)
  })().toVar();
  // Lamps and lit shops fall on them as on the ground (ground.js), or they lie there cold blue in a warm pool.
  const nl = nightLightAt(positionWorld.xz), soft = x => x.div(x.mul(0.7).add(1));
  m.emissiveNode = max(tone, vec3(0.06)).mul(vec3(1, 0.86, 0.68).mul(soft(nl.shop)).add(lampRGB(1, 0.76, 0.5).mul(soft(nl.lamp)))).mul(0.5).mul(uNight);
  // Mud lies over them once the flood has gone, thickest on the slabs (a bare one was a pale patch with square corners in it).
  const mud = siltOver(noise2(positionWorld.xz.mul(0.9)).x), k = mud.k.mul(kind.greaterThan(3.5).and(kind.lessThan(5.5)).select(float(1.3), float(0.7))).min(0.92);
  m.colorNode = mix(tone, mud.silt.mul(uNight.mul(-0.35).add(1)), k);
  m.roughnessNode = mix(kind.lessThan(3.5).select(float(0.6), float(0.85)), float(0.3), wet);
  m.metalnessNode = kind.lessThan(3.5).select(float(0.25), float(0));
  // Round lids are cut from their square.
  m.opacityNode = kind.greaterThan(2.5).and(kind.lessThan(3.5)).select(smoothstep(0.305, 0.31, length(q)).oneMinus(), float(1));
  return m;
}

export function pitsState() {
  return group ? { meshes: group.children.length, pieces: group.children.reduce((s, m) => s + m.count, 0), shown: group.children.filter(m => m.visible).length } : null;
}
