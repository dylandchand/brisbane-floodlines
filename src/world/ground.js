// Ground: a terrain mesh at twice the model's grid resolution, painted by a TSL material that reads the
// model's per-cell kinds (road, channel, levee, house; park and building on the CBD) from two small textures.
// Linear filtering gives smooth fields, so roads get rounded corners, kerbs and footpaths without extra
// geometry. On the CBD, ground that is not park is paved (plazas, footpaths, car parks).
import * as THREE from "three/webgpu";
import { texture, uniform, positionWorld, vec2, float, color, mix, smoothstep, mx_fractal_noise_float, mx_noise_float } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { W, cellX, cellZ, groundCell, sampleCells } from "./layout.js";
import { extentOverlay } from "./extent.js";

const SUB = 2;                       // mesh vertices per model cell along each axis
let mesh, kindTex, urbTex, uVex, uHill, uUrban;

function kindData() {
  const n = S.NX * S.NY, d = kindTex?.image.data.length === n * 4 ? kindTex.image.data : new Uint8Array(n * 4);
  for (let c = 0; c < n; c++) {
    const k = S.kind[c];
    d[c * 4] = k === KIND.ROAD ? 255 : 0;
    d[c * 4 + 1] = k === KIND.CHANNEL ? 255 : 0;
    d[c * 4 + 2] = k === KIND.LEVEE ? 255 : 0;
    d[c * 4 + 3] = k === KIND.ROOF ? 255 : 0;
  }
  return d;
}
function urbanData() {
  const n = S.NX * S.NY, d = urbTex?.image.data.length === n * 4 ? urbTex.image.data : new Uint8Array(n * 4);
  for (let c = 0; c < n; c++) {
    const k = S.kind[c];
    d[c * 4] = k === KIND.PARK ? 255 : 0;
    d[c * 4 + 1] = k === KIND.BUILDING ? 255 : 0;
  }
  return d;
}

function material(zlo, zhi) {
  uVex = uniform(W.vex);
  uHill = uniform(S.proc ? 6.5 : zlo + 0.62 * (zhi - zlo));
  uUrban = uniform(S.scene === "cbd" ? 1 : 0);
  const p = positionWorld;
  const uv = vec2(
    p.x.div(S.DX).add((S.NX - 1) / 2 + 0.5).div(S.NX),
    p.z.div(S.DX).add((S.NY - 1) / 2 + 0.5).div(S.NY),
  );
  const cell = texture(kindTex, uv), urb = texture(urbTex, uv);
  const elev = p.y.div(uVex);

  const broad = mx_fractal_noise_float(p.xz.mul(0.03), 3).mul(0.5).add(0.5);
  const fine = mx_noise_float(p.xz.mul(0.6));
  const patch = mx_noise_float(p.xz.mul(0.007)).mul(0.5).add(0.5);

  // Lawns and paddocks: two greens, sun-dried patches, a little grain.
  let col = mix(color("#4d7431"), color("#7a9443"), broad);
  col = mix(col, color("#a89c5c"), smoothstep(0.45, 0.85, patch).mul(0.55));
  col = col.mul(fine.mul(0.09).add(1));
  // Bushland on the higher ground.
  const bush = mix(color("#56633a"), color("#7d7150"), broad);
  col = mix(col, bush, smoothstep(uHill, uHill.add(3), elev).mul(uUrban.oneMinus()));
  // City paving wherever the CBD has no park, and building pads a shade darker.
  const paving = mix(color("#b8b2a4"), color("#a69f90"), broad).mul(fine.mul(0.05).add(1));
  col = mix(col, paving, uUrban.mul(smoothstep(0.35, 0.65, urb.r).oneMinus()));
  col = mix(col, color("#99948a"), uUrban.mul(smoothstep(0.5, 0.8, urb.g)));
  // River and creek banks: sand at the edge, mud below.
  const ch = cell.g;
  col = mix(col, color("#c3ae86"), smoothstep(0.06, 0.24, ch));
  col = mix(col, mix(color("#6b5940"), color("#8a775a"), fine.mul(0.5).add(0.5)), smoothstep(0.3, 0.55, ch));
  // Streets: footpath, kerb, asphalt.
  const rd = cell.r;
  // (On the CBD the footpath band runs along every building, so it is a darker city stone.)
  col = mix(col, mix(color("#d9d2c2"), color("#aaa395"), uUrban), smoothstep(0.38, 0.42, rd));
  col = mix(col, mix(color("#c8c1b2"), color("#9a9487"), uUrban), smoothstep(0.6, 0.62, rd));
  col = mix(col, color("#55585c").mul(fine.mul(0.06).add(1)), smoothstep(0.68, 0.71, rd));
  // House pads and user-built levees (contour brown).
  col = mix(col, color("#b9b2a2"), smoothstep(0.55, 0.75, cell.a));
  col = mix(col, color("#a8551b").mul(fine.mul(0.08).add(1)), smoothstep(0.3, 0.6, cell.b));

  const m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = extentOverlay(col, p).col;
  m.roughnessNode = mix(float(0.96), float(0.82), smoothstep(0.68, 0.71, rd));
  m.metalnessNode = float(0);
  return m;
}

export function buildGround(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); }
  kindTex?.dispose();
  kindTex = new THREE.DataTexture(kindData(), S.NX, S.NY, THREE.RGBAFormat);
  kindTex.magFilter = kindTex.minFilter = THREE.LinearFilter;
  kindTex.needsUpdate = true;
  urbTex?.dispose();
  urbTex = new THREE.DataTexture(urbanData(), S.NX, S.NY, THREE.RGBAFormat);
  urbTex.magFilter = urbTex.minFilter = THREE.LinearFilter;
  urbTex.needsUpdate = true;

  const vx = (S.NX - 1) * SUB + 1, vz = (S.NY - 1) * SUB + 1;
  const pos = new Float32Array(vx * vz * 3), idx = [];
  for (let b = 0; b < vz; b++) for (let a = 0; a < vx; a++) {
    const o = (b * vx + a) * 3;
    pos[o] = cellX(a / SUB); pos[o + 2] = cellZ(b / SUB);
  }
  for (let b = 0; b < vz - 1; b++) for (let a = 0; a < vx - 1; a++) {
    const p0 = b * vx + a, p1 = p0 + 1, p2 = p0 + vx, p3 = p2 + 1;
    idx.push(p0, p2, p1, p1, p2, p3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);

  let zlo = Infinity, zhi = -Infinity;
  for (const v of S.z) { if (v < zlo) zlo = v; if (v > zhi) zhi = v; }
  mesh = new THREE.Mesh(g, material(zlo, zhi));
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  scene.add(mesh);
  refreshGround();
  return mesh;
}

// Heights and kinds changed (levee edits, exaggeration): rewrite vertex heights and the kind texture.
export function refreshGround() {
  const p = mesh.geometry.attributes.position, a = p.array;
  for (let o = 0; o < a.length; o += 3) a[o + 1] = sampleCells(a[o], a[o + 2], groundCell) * W.vex;
  p.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.geometry.computeBoundingSphere();
  kindData();
  kindTex.needsUpdate = true;
  uVex.value = W.vex;
}
