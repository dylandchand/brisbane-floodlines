// A low railing round the tile's rim, drawn only while walking, so what stops you at the edge of the model is
// something you can see: before it, an invisible clamp stopped the walker short of the plinth. Galvanised posts every
// 2 m with a top and a middle rail, 1 m tall, RIM metres in from the plinth's edge (the edge cells' centres), standing
// on the ground or, where the river or a flood meets the edge, on the water like a boom. Only the stretch within
// REACH of the walker is drawn, refreshed as they move and every second (the water rises and falls).
import * as THREE from "three/webgpu";
import { scene } from "../render/engine.js";
import { S } from "../sim/solver.js";
import { W, cellX, cellZ, groundAt, sampleCells } from "../world/layout.js";
import { standAt } from "../world/kerb.js";
import { sendFirst } from "../render/upload.js";
import { deckTopsAt } from "./decks.js";

export const RIM = 0.25;                 // the rail's line, in from the plinth's edge
const REACH = 120, STEP = 2, H = 1.0, MAX = 1000;
let mesh = null, lastX = Infinity, lastZ = Infinity, clock = 0;

// Half extents of the walkable tile: the rail's line, x and z.
export const rimHalf = () => [cellX(S.NX - 1) - RIM, cellZ(S.NY - 1) - RIM];

function make() {
  const mat = new THREE.MeshStandardNodeMaterial({ color: 0x8d9396, roughness: 0.45, metalness: 0.6 });
  mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, MAX);
  mesh.count = 0; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
  mesh.visible = false; mesh.name = "walk rim";
  mesh.userData.part = "walk rim";
  // One instance of zero size from the start, so the shader is built with the rest (world/warmup.js) rather than on
  // the first walk.
  mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0)); mesh.count = 1;
  scene.add(mesh);
}
make();

// Where the rail stands at a point: the ground (with the footpath's rise) or the water over it.
const baseAt = (x, z) => Math.max(standAt(x, z), groundAt(x, z) + Math.max(0, sampleCells(x, z, c => S.h[c])) * W.vex);

const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), Sc = new THREE.Vector3(), A = new THREE.Vector3(), U = new THREE.Vector3(1, 0, 0);
function rebuild(wx, wz) {
  const [hx, hz] = rimHalf();
  let n = 0;
  const put = (x, y, z, sx, sy, sz, dir) => {
    if (n >= MAX) return;
    if (dir) Q.setFromUnitVectors(U, dir); else Q.identity();
    mesh.setMatrixAt(n++, M.compose(P.set(x, y, z), Q, Sc.set(sx, sy, sz)));
  };
  // Each side: a run of posts along it near the walker, with rails between.
  const side = (fixed, along, lo, hi, onX) => {
    const a0 = Math.max(lo, Math.ceil((along - REACH) / STEP) * STEP), a1 = Math.min(hi, along + REACH);
    let prev = null, prevDecks = [];
    const stops = [];
    for (let a = a0; a < a1; a += STEP) stops.push(a);
    if (a1 >= hi) stops.push(hi);
    if (a0 <= lo && stops[0] !== lo) stops.unshift(lo);
    for (const a of stops) {
      const x = onX ? a : fixed, z = onX ? fixed : a, y = baseAt(x, z);
      put(x, y + H / 2 - 0.05, z, 0.06, H + 0.1, 0.06);
      if (prev) for (const h of [H, H * 0.5]) {
        A.set(x - prev.x, y - prev.y, z - prev.z); const L = A.length(); A.normalize();
        put((x + prev.x) / 2, (y + prev.y) / 2 + h, (z + prev.z) / 2, L, 0.045, 0.045, A);
      }
      prev = { x, y, z };
      // On a deck that runs off the tile (the Story Bridge, the expressway), the rail stands on it too.
      const decks = deckTopsAt(x, z).filter(d => d.y > y + 1.5);
      for (const d of decks) {
        put(x, d.y + H / 2 - 0.05, z, 0.06, H + 0.1, 0.06);
        const pd = prevDecks.find(q => Math.abs(q.y - d.y) < 1);
        if (pd) for (const h of [H, H * 0.5]) {
          A.set(x - pd.x, d.y - pd.y, z - pd.z); const L = A.length(); A.normalize();
          put((x + pd.x) / 2, (d.y + pd.y) / 2 + h, (z + pd.z) / 2, L, 0.045, 0.045, A);
        }
      }
      prevDecks = decks.map(d => ({ x, y: d.y, z }));
    }
  };
  if (Math.abs(wz + hz) < REACH) side(-hz, wx, -hx, hx, true);
  if (Math.abs(wz - hz) < REACH) side(hz, wx, -hx, hx, true);
  if (Math.abs(wx + hx) < REACH) side(-hx, wz, -hz, hz, false);
  if (Math.abs(wx - hx) < REACH) side(hx, wz, -hz, hz, false);
  mesh.count = n;
  sendFirst(mesh.instanceMatrix, n);
  lastX = wx; lastZ = wz; clock = 0;
}

// Once a frame: on, rebuilt round (x, z) when they have moved 15 m or a second has passed; off, hidden.
export function updateRim(on, x, z, dt) {
  if (!on || !S.NX) { if (mesh) mesh.visible = false; lastX = Infinity; return; }
  if (mesh.parent !== scene) scene.add(mesh);
  mesh.visible = true;
  clock += dt;
  if (Math.hypot(x - lastX, z - lastZ) > 15 || clock > 1) rebuild(x, z);
}
