// The edges of places on the CBD (edges.json, built by tools/cbd/edges.mjs): fences, walls, retaining walls, hedges,
// guard rails and gates from OpenStreetMap. Scenery: the model never sees them, and water rises past them.
//
// Walls are merged into one mesh per 200 m block, hidden from afar. Fences are instanced panels in 100 m blocks:
// close up (NEAR) every picket, mesh square and board is drawn; farther out (to FAR) only the posts and rails, with
// a faint fill where the pickets are, which would only shimmer as geometry a pixel wide. Phones: shorter distances,
// no fence shadows.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { standAt } from "./kerb.js";
import { W } from "./layout.js";
import { city } from "./city.js";
import { anzacStairs } from "./mainwalk/anzac.js";
import { quality } from "../render/engine.js";
import { hideBeyond, forgetFar, onFar } from "./farview.js";
import { blocks } from "./facadeparts.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { vec3, float, uv, attribute, fract, abs, min, max, smoothstep, mix, fwidth, floor, sin, select, step, vec2, If, Fn } from "three/tsl";
import { uRainWet } from "../water/field.js";
import { noise2 } from "../water/noise.js";
import { whole } from "./pace.js";

let group = null;
const fenceBlocks = [];   // { near, far, box } switched by distance each frame
let NEAR = 70, FAR = 240;
const WALL_FAR = 650;
const BASE = 0.6;   // the stone base under a stone fence's palisade (style 5)

// Wall colours by material (1 concrete, 2 sandstone, 3 brick) and kind (3 hedge, 4 guard rail, 5 jersey barrier).
const WALL_COL = { 9: 0xd3d9d8, 1: 0x9e9a91, 2: 0xc4b597, 3: 0x8a5040 };
const KIND_COL = { 3: 0x425230, 4: 0xa9afb3, 5: 0xb8b3a9 };
// What the wall pattern draws (an attribute per vertex): 1 concrete panels, 2 coursed stone, 3 brick, 4 hedge, 5 steel, 6 rubble.
const PATTERN = { 1: 1, 2: 2, 3: 3 };
const RUBBLE = 0xa08d78;   // rough field stone, as photographed at the Kangaroo Point lookout (pattern 6)

// Builders' hoardings, put in by hand where the 2019 survey caught a building site: a bare bank of earth stood open to the
// street, and flattening it would move the model's water. World metres. Albert Street, by Margaret Street.
const SITES = [[194.5, 94, 196.5, 88, 202, 84, 212, 86, 220, 91.5, 226, 97.5, 236, 100]];
// Such a line in the data's terms (local metres, height over the ground), a point every 2.4 m, a panel's width.
function hoarding(p, ox, oz) {
  const out = [];
  for (let k = 0; k + 3 < p.length; k += 2) {
    const [x0, z0, x1, z1] = p.slice(k, k + 4), n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2.4));
    for (let q = k ? 1 : 0; q <= n; q++) out.push(x0 + (x1 - x0) * q / n + ox, z0 + (z1 - z0) * q / n + oz, 2.7);
  }
  return out;
}

export const buildEdges = (...a) => whole(edgePieces(...a));
export function* edgePieces(scene) {
  forgetFar(o => o.userData.far === "edges");
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); }); group = null; }
  fenceBlocks.length = 0;
  const E = city.data?.edges;
  if (S.scene !== "cbd" || !E) return;
  const low = quality === "low";
  NEAR = low ? 25 : 70; FAR = low ? 120 : 240;
  group = new THREE.Group(); group.name = "edges";
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  if (!E.sites && E.walls) { E.sites = true; E.walls.push(...SITES.map(p => ({ k: 1, t: 0.12, m: 9, s: 1, p: hoarding(p, ox, oz) }))); }   // (into the data, so the walker and the people keep clear of them)
  const gates = [];
  yield; for (let k = 0; k < (E.gates || []).length; k += 6) gates.push(E.gates.slice(k, k + 6));

  // ---------- walls, retaining walls, hedges, rails ----------
  // (Free-standing stone walls, all of them on top of the Kangaroo Point cliffs, are rough stone with a steel rail along the top.)
  // (A retaining wall's measured height jumps where the survey hit a bush or a rail: one that stands out by 0.9 m from its neighbours takes
  // their middle value. At Howard Smith Wharves one stood up as a dark triangle in the path.)
  const mid = (h, k) => { const q = h.slice(Math.max(0, k - 2), k + 3).sort((a, b) => a - b), m = q[q.length >> 1]; return Math.abs(h[k] - m) > 0.9 ? m : h[k]; };
  if (!E.evened) { E.evened = true; for (const w of E.walls || []) if (w.k === 2) { const h = w.p.filter((_, k) => k % 3 === 2); h.forEach((_, k) => { w.p[3 * k + 2] = mid(h, k); }); } }
  const runs = (E.walls || []).map(w => ({ ...w, rubble: w.k === 1 && w.m === 2, pts: Array.from({ length: w.p.length / 3 }, (_, k) => [w.p[3 * k] - ox, w.p[3 * k + 1] - oz, w.p[3 * k + 2]]) }));
  // Stone bases under the stone fences (style 5): a low wall, the palisade standing on it.
  yield; for (const f of E.fences || []) if (f.s === 5) runs.push({ k: 1, t: 0.4, m: 2, pts: Array.from({ length: f.p.length / 2 }, (_, k) => [f.p[2 * k] - ox, f.p[2 * k + 1] - oz, BASE]) });
  // (An end of a retaining wall that meets no other wall runs down into the slope: cut off square it stood in the path as a dark slab.)
  const walls = runs.filter(r => r.k < 3), meets = (r, [x, z]) => walls.some(o => o !== r && o.pts.some(q => Math.abs(q[0] - x) < 1 && Math.abs(q[1] - z) < 1));
  yield; for (const r of runs) if (r.k === 2) r.free = [!meets(r, r.pts[0]), !meets(r, r.pts.at(-1))];
  const wallMat = wallMaterial();
  for (const list of blocks(runs, r => r.pts[0], 200)) { yield;
    const geos = list.flatMap(r => r.rubble ? [wallGeometry(r), topRail(r)] : [wallGeometry(r)]).filter(Boolean);
    if (!geos.length) continue;
    const m = new THREE.Mesh(mergeGeometries(geos), wallMat);
    geos.forEach(g => g.dispose());
    m.castShadow = !low; m.receiveShadow = true; m.userData.far = "edges";
    group.add(m); hideBeyond(m, low ? 320 : WALL_FAR);
  }

  // ---------- fences: instanced panels, a panel per 2 m step ----------
  const panels = [];   // { s, x0, z0, y0, x1, z1, y1, h, base }
  for (const f of E.fences || []) { yield;
    const n = f.p.length / 2, h = f.s === 5 ? Math.max(0.5, f.h - BASE) : f.h, base = f.s === 5 ? BASE : 0, s = f.s === 5 ? 1 : f.s;
    for (let k = 0; k < n - 1; k++) {
      const x0 = f.p[2 * k] - ox, z0 = f.p[2 * k + 1] - oz, x1 = f.p[2 * k + 2] - ox, z1 = f.p[2 * k + 3] - oz;
      // A gate on this line takes the panels within half its width (its piers are drawn below).
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
      if (gates.some(([gx, gy, , , kind, w]) => kind === 1 && Math.hypot(gx - ox - mx, gy - oz - mz) < w / 2 + 0.6)) continue;
      panels.push({ s, x0, z0, x1, z1, y0: f.y ? f.y[k] * W.vex : standAt(x0, z0) + base, y1: f.y ? f.y[k + 1] * W.vex : standAt(x1, z1) + base, h, last: k === n - 2 });
    }
  }
  const mats = fenceMaterials();
  const M = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  for (const list of blocks(panels, p => [p.x0, p.z0], 100)) { yield;
    const box = new THREE.Box3();
    for (const p of list) { box.expandByPoint(new THREE.Vector3(p.x0, p.y0, p.z0)); box.expandByPoint(new THREE.Vector3(p.x1, p.y1 + p.h, p.z1)); }
    const near = new THREE.Group(), far = new THREE.Group();
    for (const s of [1, 2, 3, 4]) {
      const ps = list.filter(p => p.s === s); if (!ps.length) continue;
      const lens = new Float32Array(ps.length);
      const inst = (geo, mat, shadow) => {
        const m = new THREE.InstancedMesh(geo.clone(), mat, ps.length);   // its own copy: "len" is per mesh
        ps.forEach((p, i) => {
          // The panel's x runs along the step and climbs with the ground; y stays upright (pickets plumb), z across.
          const dx = p.x1 - p.x0, dz = p.z1 - p.z0, L = Math.hypot(dx, dz) || 1;
          X.set(dx, p.y1 - p.y0, dz); Y.set(0, p.h, 0); Z.set(-dz / L, 0, dx / L);
          M.makeBasis(X, Y, Z).setPosition(p.x0, p.y0, p.z0);
          m.setMatrixAt(i, M); lens[i] = L;
        });
        m.geometry.setAttribute("len", new THREE.InstancedBufferAttribute(lens, 1));
        m.castShadow = shadow && !low; m.receiveShadow = true; m.frustumCulled = true;
        m.computeBoundingBox(); m.computeBoundingSphere();
        return m;
      };
      near.add(inst(panelGeometry(s, true), mats.near[s], s !== 4));
      far.add(inst(panelGeometry(s, false), [mats.frame, mats.fill[s]], false));
    }
    // A post at the end of each run.
    const ends = list.filter(p => p.last);
    if (ends.length) {
      const m = new THREE.InstancedMesh(postGeometry(), mats.frame, ends.length);
      ends.forEach((p, i) => { M.makeScale(1, p.h, 1).setPosition(p.x1, p.y1, p.z1); m.setMatrixAt(i, M); });
      m.castShadow = !low; m.receiveShadow = true; m.computeBoundingBox(); m.computeBoundingSphere();
      near.add(m);
      far.add(new THREE.InstancedMesh(m.geometry, m.material, m.count).copy(m));
    }
    // The meshes themselves are switched (not their groups), and start hidden: the opening view's shader warm-up
    // (world/warmup.js) brings in only what it sees, and street level's compiles one of each shader.
    const nearM = [...near.children], farM = [...far.children];
    for (const m of [...nearM, ...farM]) m.visible = false;
    group.add(near, far);
    fenceBlocks.push({ near: nearM, far: farM, box });
  }

  // ---------- steps: solid flights on the drawn ground, handrails where OSM says ----------
  const flights = [];
  for (const st of E.steps || []) { yield; const f = !anzacStairs(st.p[0] - ox, st.p[1] - oz) && stairs(st, ox, oz); if (f) flights.push(f); }
  if (flights.length) {
    const stairMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85 });
    const railMat = new THREE.MeshStandardNodeMaterial({ color: 0x8d9396, roughness: 0.45, metalness: 0.6 });
    for (const list of blocks(flights, f => f.at, 200)) {
      for (const [key, mat] of [["stairs", stairMat], ["rails", railMat]]) {
        const gs = list.flatMap(f => f[key]); if (!gs.length) continue;
        const m = new THREE.Mesh(mergeGeometries(gs), mat);
        gs.forEach(g => g.dispose());
        m.castShadow = !low; m.receiveShadow = true; m.userData.far = "edges";
        group.add(m); hideBeyond(m, low ? 150 : key === "rails" ? 220 : 380);
      }
    }
  }

  // ---------- masonry piers along the fences that have them (by hand: Customs House), a cap on each ----------
  const pierGeos = [];
  for (const f of E.fences || []) { yield;
    if (!f.pi) continue;
    const pts = Array.from({ length: f.p.length / 2 }, (_, k) => [f.p[2 * k] - ox, f.p[2 * k + 1] - oz]);
    let along = 0, next = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, az] = pts[k], [bx, bz] = pts[k + 1], L = Math.hypot(bx - ax, bz - az), a = Math.atan2(-(bz - az), bx - ax);
      while (next <= along + L + 1e-6) {
        const t = (next - along) / L, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = standAt(x, z);
        if (!gates.some(([gx, gy, , , kind, w]) => kind === 1 && Math.hypot(gx - ox - x, gy - oz - z) < w / 2 + 0.3)) {
          pierGeos.push(new THREE.BoxGeometry(0.46, f.h + 0.25, 0.46).translate(0, (f.h + 0.25) / 2 - 0.2, 0).rotateY(a).translate(x, y, z));
          pierGeos.push(new THREE.BoxGeometry(0.58, 0.1, 0.58).translate(0, f.h + 0.1, 0).rotateY(a).translate(x, y, z));
        }
        next += f.pi;
      }
      along += L;
    }
  }
  if (pierGeos.length) {
    const m = new THREE.Mesh(mergeGeometries(pierGeos.map(g => { g.deleteAttribute("uv"); return g; })), new THREE.MeshStandardNodeMaterial({ color: WALL_COL[2], roughness: 0.85 }));
    m.castShadow = !low; m.receiveShadow = true; m.userData.far = "edges";
    group.add(m); hideBeyond(m, 500);
  }

  // ---------- gates: piers either side of a gate in a fence or wall; a boom across a lift gate ----------
  const gateGeos = [];
  for (const [gx, gy, ux, uy, kind, w] of gates) { yield;
    const x = gx - ox, z = gy - oz, y = standAt(x, z), a = Math.atan2(-uy, ux);
    if (kind === 1) {
      for (const s of [-1, 1]) gateGeos.push(new THREE.BoxGeometry(0.42, 1.7, 0.42).translate(0, 0.85, 0).rotateY(a).translate(x + ux * s * (w / 2 + 0.21), y - 0.05, z + uy * s * (w / 2 + 0.21)));
    } else {
      const bx = x - ux * w / 2, bz = z - uy * w / 2;
      gateGeos.push(new THREE.BoxGeometry(0.3, 1.0, 0.3).translate(0, 0.5, 0).rotateY(a).translate(bx, y, bz));
      gateGeos.push(new THREE.BoxGeometry(w, 0.07, 0.07).translate(w / 2, 0.92, 0).rotateY(a).translate(bx, y, bz));
    }
  }
  if (gateGeos.length) {
    const g = mergeGeometries(gateGeos.map(g => { g.deleteAttribute("uv"); return g; }));
    const m = new THREE.Mesh(g, new THREE.MeshStandardNodeMaterial({ color: 0x8f8a80, roughness: 0.8 }));
    m.castShadow = !low; m.receiveShadow = true; m.userData.far = "edges";
    group.add(m); hideBeyond(m, 400);
  }
  scene.add(group);
}

// Close-up or far-off panels, by the camera's distance from each block (once a frame, with the grids' choice).
onFar((p, all) => {
  for (const b of fenceBlocks) {
    const d = b.box.distanceToPoint(p);
    const n = !!all || d < NEAR, f = !!all || (d >= NEAR && d < FAR);   // the warm-up shows both, so both are compiled
    for (const m of b.near) m.visible = n;
    for (const m of b.far) m.visible = f;
  }
});

// ---------- geometry ----------
// A flight of steps from OSM, from its lower end to its upper one, hugging the drawn ground (which the 5 m cells
// smooth, so a straight flight between its ends was buried where the slope bulges): every 0.32 m along it a tread at
// the ground's running highest point so far, snapped up to a whole riser (OSM's step_count when it fits, else 0.16 m);
// treads at one level join into a landing. Each step is a block down to below the ground. Handrails 0.9 m over the
// treads, on posts every 1.5 m. Flights the drawn ground doesn't climb (under 0.2 m) aren't drawn.
const STAIR_TREAD = new THREE.Color(0xb9b4aa), STAIR_RISER = new THREE.Color(0x8c8880);
function stairs(st, ox, oz) {
  let P = [];
  for (let k = 0; k < st.p.length; k += 2) P.push([st.p[k] - ox, st.p[k + 1] - oz]);
  // Keep the corners (the data has a point every metre).
  P = P.filter((q, k) => {
    if (k === 0 || k === P.length - 1) return true;
    const a = P[k - 1], b = P[k + 1], d1 = Math.atan2(q[1] - a[1], q[0] - a[0]), d2 = Math.atan2(b[1] - q[1], b[0] - q[0]);
    return Math.abs(Math.atan2(Math.sin(d2 - d1), Math.cos(d2 - d1))) > 0.09;
  });
  let y0 = standAt(...P[0]), y1 = standAt(...P[P.length - 1]);
  if (y1 < y0) { P.reverse(); [y0, y1] = [y1, y0]; }
  const R = y1 - y0; if (R < 0.2) return null;
  const S = [0]; for (let k = 1; k < P.length; k++) S.push(S[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
  const L = S[S.length - 1]; if (L < 0.6) return null;
  const riser = st.c && R / st.c >= 0.1 && R / st.c <= 0.22 ? R / st.c : 0.16;
  // Where along the flight a distance s falls: the point and the direction there.
  const at = s => { let k = 1; while (k < S.length - 1 && S[k] < s) k++; const t = (s - S[k - 1]) / (S[k] - S[k - 1] || 1), a = P[k - 1], b = P[k]; const L2 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / L2, (b[1] - a[1]) / L2]; };
  const cells = Math.max(2, Math.round(L / 0.32)), dl = L / cells, levels = [];
  let run = y0, low = y0;
  for (let i = 0; i < cells; i++) {
    const [x, z] = at(Math.min(L, (i + 1) * dl)), g = standAt(x, z);
    low = Math.min(low, g); run = Math.max(run, g);
    // at most a riser above the last tread (a 5 m cell's step in the drawn ground would make one tall block)
    const want = y0 + riser * Math.max(1, Math.ceil((run - y0) / riser - 0.2));
    levels.push(Math.min(want, (levels[i - 1] ?? y0) + riser));
  }
  const stairsG = [], railsG = [], w = st.w;
  for (let i = 0; i < cells; ) {
    let j = i; while (j + 1 < cells && levels[j + 1] === levels[i]) j++;
    const sa = i * dl, sb = (j + 1) * dl;
    // a landing or a tread may bend with the flight: split it at the flight's corners
    const cuts = [sa, ...S.filter(v => v > sa + 0.05 && v < sb - 0.05), sb];
    for (let k = 0; k < cuts.length - 1; k++) {
      const [xa, za, ux, uz] = at(cuts[k]), [xb, zb] = at(cuts[k + 1]), len = Math.hypot(xb - xa, zb - za) + 0.03;
      // its foot just below the lowest ground under it (corners and middle), so its sides don't stand proud downhill
      let gl = Infinity; for (const [px, pz] of [[xa, za], [xb, zb], [(xa + xb) / 2, (za + zb) / 2]]) for (const sd of [-0.5, 0, 0.5]) gl = Math.min(gl, standAt(px - uz * sd * w, pz + ux * sd * w));
      const bottom = Math.min(gl, levels[i] - 0.1) - 0.25, h = levels[i] - bottom;
      const g = new THREE.BoxGeometry(len, h, w).translate(len / 2, h / 2, 0).rotateY(Math.atan2(-(zb - za), xb - xa)).translate(xa, bottom, za);
      g.deleteAttribute("uv");
      const nrm = g.attributes.normal, col = new Float32Array(nrm.count * 3);
      for (let v = 0; v < nrm.count; v++) (nrm.getY(v) > 0.5 ? STAIR_TREAD : STAIR_RISER).toArray(col, v * 3);
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      stairsG.push(g);
    }
    i = j + 1;
  }
  const levelAt = s => levels[Math.min(cells - 1, Math.max(0, Math.floor(s / dl)))];
  // Handrails: posts and a rail per straight stretch, each side the data says.
  const sides = st.r === 3 ? [-1, 1] : st.r === 1 ? [1] : st.r === 2 ? [-1] : st.r === 4 ? [0] : [];
  const M = new THREE.Matrix4(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  for (const side of sides) {
    const off = side * (w / 2 - 0.08), m = Math.max(1, Math.round(L / 1.5)), pts = [];
    for (let j = 0; j <= m; j++) {
      const sv = L * j / m, [x, z, ux, uz] = at(sv);
      // the rail over the treads either side of the post, so it slopes up a flight and runs level on a landing
      const y = (levelAt(Math.max(0, sv - 0.4)) + levelAt(Math.min(L - 0.01, sv + 0.4))) / 2 + 0.9;
      pts.push([x - uz * off, y, z + ux * off, levelAt(Math.min(L - 0.01, sv))]);
    }
    for (let j = 0; j < pts.length; j++) {
      const [x, y, z, base] = pts[j];
      const post = new THREE.CylinderGeometry(0.025, 0.025, y - base + 0.05, 6).translate(x, (y + base - 0.05) / 2, z);
      post.deleteAttribute("uv"); railsG.push(post);
      if (j === pts.length - 1) break;
      const [x2, y2, z2] = pts[j + 1];
      X.set(x2 - x, y2 - y, z2 - z); const hz = Math.hypot(X.x, X.z) || 1; Y.set(0, 0.045, 0); Z.set(-X.z / hz * 0.045, 0, X.x / hz * 0.045);
      const rail = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0);
      rail.applyMatrix4(M.makeBasis(X, Y, Z).setPosition(x, y, z)); rail.deleteAttribute("uv");
      railsG.push(rail);
    }
  }
  return { at: P[0], stairs: stairsG.map(g => g.toNonIndexed()), rails: railsG.map(g => (g.index ? g.toNonIndexed() : g)) };
}

// A wall along a run of [x, z, h] points (world metres): two faces, a top, end caps. uv: u along the run (m), v up
// the wall from its foot (m); `pat` picks the pattern.
function wallGeometry(r) {
  const P = r.pts; if (P.length < 2) return null; if (r.mouth) return mouthGeometry(r); if (r.ramp) return rampGeometry(r);
  const n = P.length, half = (r.t || 0.3) / 2, pos = [], uvs = [], col = [], pat = [], idx = [];
  const c = new THREE.Color(r.rubble ? RUBBLE : KIND_COL[r.k] ?? WALL_COL[r.m] ?? WALL_COL[1]), pt = r.rubble ? 6 : r.k === 3 ? 4 : r.k === 4 ? 5 : PATTERN[r.m] ?? 1;
  const L = [], R = [], top = [], bot = [], along = [0];
  for (let k = 0; k < n; k++) {
    const a = P[Math.max(0, k - 1)], b = P[Math.min(n - 1, k + 1)], dl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ux = (b[0] - a[0]) / dl, uz = (b[1] - a[1]) / dl, nx = -uz, nz = ux;
    if (k) along.push(along[k - 1] + Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]));
    const [x, z, h] = P[k];
    L.push([x + nx * half, z + nz * half]); R.push([x - nx * half, z - nz * half]);
    if (r.k === 2 && r.q) {
      // One worked out from the roads' levels (world/ledges.js): its foot and its top are known. `up`: a concrete barrier, or a coping under a railing.
      const lowSide = r.s > 0 ? 1 : -1;
      bot.push(Math.min(r.q[2 * k] * W.vex, standAt(x + nx * lowSide * 0.6, z + nz * lowSide * 0.6)) - 0.3); top.push(r.q[2 * k + 1] * W.vex + r.up);
    } else if (r.k === 2) {
      // A retaining wall: its foot on the low side's ground, its top the high side's (a parapet at most 0.6 m
      // proud of it: the 5 m ground smooths the real step, so the measured height alone could stand far above it).
      const lowSide = r.s > 0 ? 1 : -1;   // the DEM's low side: right of the way's direction is +n (z south, like the data's y)
      const gL = standAt(x + nx * lowSide * 1.2, z + nz * lowSide * 1.2), gH = standAt(x - nx * lowSide * 1.2, z - nz * lowSide * 1.2);
      bot.push(Math.min(gL, gH) - 0.3); top.push((k === 0 && r.free?.[0]) || (k === n - 1 && r.free?.[1]) ? standAt(x, z) + 0.04 : Math.max(gH + 0.15, Math.min(gL + h, gH + 0.6)));
    } else if (r.k === 4) {
      const g = standAt(x, z); bot.push(g + 0.45); top.push(g + h);
    } else {
      const g0 = standAt(x + nx * half, z + nz * half), g1 = standAt(x - nx * half, z - nz * half);
      bot.push(Math.min(g0, g1) - 0.25); top.push(Math.max(g0, g1) + h);
    }
  }
  const v = (x, y, z, u, w) => { pos.push(x, y, z); uvs.push(u, w); col.push(c.r, c.g, c.b); pat.push(pt); return pos.length / 3 - 1; };
  const quad = (a, b, cc, d) => idx.push(a, b, cc, a, cc, d);
  for (let k = 0; k < n - 1; k++) {
    for (const [S, flip] of [[L, false], [R, true]]) {
      const a = v(S[k][0], bot[k], S[k][1], along[k], 0), b = v(S[k + 1][0], bot[k + 1], S[k + 1][1], along[k + 1], 0);
      const cc = v(S[k + 1][0], top[k + 1], S[k + 1][1], along[k + 1], top[k + 1] - bot[k + 1]), d = v(S[k][0], top[k], S[k][1], along[k], top[k] - bot[k]);
      flip ? quad(a, d, cc, b) : quad(a, b, cc, d);
    }
    const a = v(L[k][0], top[k], L[k][1], along[k], 0), b = v(L[k + 1][0], top[k + 1], L[k + 1][1], along[k + 1], 0);
    const cc = v(R[k + 1][0], top[k + 1], R[k + 1][1], along[k + 1], 2 * half), d = v(R[k][0], top[k], R[k][1], along[k], 2 * half);
    quad(a, d, cc, b);
  }
  for (const k of [0, n - 1]) {
    const a = v(L[k][0], bot[k], L[k][1], 0, 0), b = v(R[k][0], bot[k], R[k][1], 2 * half, 0), cc = v(R[k][0], top[k], R[k][1], 2 * half, top[k] - bot[k]), d = v(L[k][0], top[k], L[k][1], 0, top[k] - bot[k]);
    k === 0 ? quad(a, d, cc, b) : quad(a, b, cc, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("pat", new THREE.Float32BufferAttribute(pat, 1));
  g.setIndex(idx);
  const ng = g.toNonIndexed(); g.dispose();
  ng.computeVertexNormals();
  return ng;
}

// A tunnel's front (roadsides.json, tools/cbd/mouths.mjs): concrete across the whole cutting with its openings, and behind each a room that goes
// dark as it goes in, as a tunnel does from outside by day. In wallGeometry's own attributes, so it is drawn with the other walls.
function mouthGeometry(r) {
  const m = r.mouth, e = W.vex, pos = [], nor = [], uvs = [], col = [], pat = [], P = r.pts, [dx, dz] = m.d, tx = -dz, tz = dx, T = P.map((_, k) => m.p[8 * k + 3] * e);
  // (The front's middle in world metres, from its points: they run square to the way in, evenly either side.)
  const cx = (P[0][0] + P.at(-1)[0]) / 2, cz = (P[0][1] + P.at(-1)[1]) / 2, V = P.map(p => (p[0] - cx) * tx + (p[1] - cz) * tz), at = (u, v, y) => [cx + dx * u + tx * v, y, cz + dz * u + tz * v];
  const foot = u => (m.foot + m.grade * u) * e, ceil = (m.foot + m.clear) * e, F = -0.25, B = 0.25, gray = new THREE.Color(0xaaa69c), road = new THREE.Color(0x3b3b3d);
  const top = v => { let k = 0; while (k + 2 < V.length && V[k + 1] < v) k++; const s = Math.max(0, Math.min(1, (v - V[k]) / (V[k + 1] - V[k]))); return T[k] + (T[k + 1] - T[k]) * s + 0.12; };
  // Four corners in turn, the way they face, a colour (or one a corner) and a pattern; uv along and up from the foot.
  const quad = (q, n, c, p, uv = [[0, 1], [2.4, 1], [2.4, 2], [0, 2]]) => {
    const [a, b, d] = q, x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], y = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], f = (x[1] * y[2] - x[2] * y[1]) * n[0] + (x[2] * y[0] - x[0] * y[2]) * n[1] + (x[0] * y[1] - x[1] * y[0]) * n[2];
    for (const i of f > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { pos.push(...q[i]); nor.push(...n); uvs.push(...uv[i]); const g = Array.isArray(c) ? c[i] : c; col.push(g.r, g.g, g.b); pat.push(p); }
  };
  // The front: a strip from the foot (or an opening's head) to the top, between every point and every opening's edge.
  const cuts = [...new Set([...V, ...m.o.flat()])].sort((a, b) => a - b), low = foot(0) - 0.7;
  for (let k = 0; k + 1 < cuts.length; k++) {
    const a = cuts[k], b = cuts[k + 1]; if (b - a < 0.01) continue; const open = m.o.some(o => a >= o[0] - 0.01 && b <= o[1] + 0.01), y = open ? ceil : low, ta = Math.max(y + 0.05, top(a)), tb = Math.max(y + 0.05, top(b)), f0 = foot(0);
    quad([at(F, a, y), at(F, b, y), at(F, b, tb), at(F, a, ta)], [-dx, 0, -dz], gray, 1, [[a + 50, y - f0], [b + 50, y - f0], [b + 50, tb - f0], [a + 50, ta - f0]]);
    quad([at(F, a, ta), at(F, b, tb), at(B, b, tb), at(B, a, ta)], [0, 1, 0], gray, 5); quad([at(B, a, y), at(B, b, y), at(B, b, tb), at(B, a, ta)], [dx, 0, dz], gray, 5);
  }
  for (const [v, s] of [[V[0], -1], [V.at(-1), 1]]) quad([at(F, v, low), at(B, v, low), at(B, v, top(v)), at(F, v, top(v))], [tx * s, 0, tz * s], gray, 5);
  // Each room: its sides, roof and floor in lengths, darker by the metre, and nothing to see at its end.
  const lit = [1, 0.5, 0.2, 0.06, 0.02], deep = [F, 0.12 * m.deep, 0.3 * m.deep, 0.6 * m.deep, m.deep], dim = (c, k) => c.clone().multiplyScalar(lit[k]);
  for (const [a, b] of m.o) {
    for (let k = 0; k + 1 < deep.length; k++) {
      const u = deep[k], w = deep[k + 1], g = dim(gray, k), h = dim(gray, k + 1), c = [g, h, h, g], yu = foot(u), yw = foot(w);
      quad([at(u, a, yu - 0.6), at(w, a, yw - 0.6), at(w, a, ceil), at(u, a, ceil)], [tx, 0, tz], c, 5); quad([at(u, b, yu - 0.6), at(w, b, yw - 0.6), at(w, b, ceil), at(u, b, ceil)], [-tx, 0, -tz], c, 5);
      quad([at(u, a, ceil), at(w, a, ceil), at(w, b, ceil), at(u, b, ceil)], [0, -1, 0], c, 5);
      if (!m.rail) { const i = dim(road, k), j = dim(road, k + 1); quad([at(u, a, yu + 0.02), at(w, a, yw + 0.02), at(w, b, yw + 0.02), at(u, b, yu + 0.02)], [0, 1, 0], [i, j, j, i], 5); }
      else { const i = dim(gray, k).multiplyScalar(0.45), j = dim(gray, k + 1).multiplyScalar(0.45); quad([at(u, a, yu + 0.02), at(w, a, yw + 0.02), at(w, b, yw + 0.02), at(u, b, yu + 0.02)], [0, 1, 0], [i, j, j, i], 5); }
    }
    quad([at(m.deep, a, foot(m.deep) - 0.6), at(m.deep, b, foot(m.deep) - 0.6), at(m.deep, b, ceil), at(m.deep, a, ceil)], [-dx, 0, -dz], dim(gray, 4).multiplyScalar(0.5), 5);
  }
  const g = new THREE.BufferGeometry(); for (const [n, a, k] of [["position", pos, 3], ["normal", nor, 3], ["uv", uvs, 2], ["color", col, 3], ["pat", pat, 1]]) g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
  return g;
}

// A car park's ramp (roadsides.json `ramps`, tools/cbd/ramps.mjs): its floor and the front its opening is in
// (carparks.js stands the opening before it). In wallGeometry's own attributes.
function rampGeometry(r) {
  const m = r.ramp, e = W.vex, pos = [], uvs = [], col = [], pat = [], [dx, dz] = m.d, tx = -dz, tz = dx, { width, height } = city.data.meta, cx = m.x - width / 2, cz = m.y - height / 2, at = (u, v, y) => [cx + dx * u + tx * v, y * e, cz + dz * u + tz * v];
  const gray = new THREE.Color(0xa6a298), slab = new THREE.Color(0x85827b);
  const quad = (q, n, c, p, uv) => { const [a, b, d] = q, x = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], y = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], f = (x[1] * y[2] - x[2] * y[1]) * n[0] + (x[2] * y[0] - x[0] * y[2]) * n[1] + (x[0] * y[1] - x[1] * y[0]) * n[2];
    for (const i of f > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) { pos.push(q[i][0], q[i][1], q[i][2]); uvs.push(...uv[i]); col.push(c.r, c.g, c.b); pat.push(p); } };
  // The front, closed (what shows in its opening is drawn on it), a hand thicker than its parapet is deep.
  const a = -m.e - 0.15, b = m.e + 0.15, lo = m.foot - 0.5, hi = m.brow + (m.house ? 0 : 1), F = -0.05, B = 0.35, wall = (q, n, u0, u1) => quad(q, n, gray, 1, [[u0, 0.3], [u1, 0.3], [u1, hi - lo], [u0, hi - lo]]);
  wall([at(F, a, lo), at(F, b, lo), at(F, b, hi), at(F, a, hi)], [-dx, 0, -dz], 50 + a, 50 + b); wall([at(B, a, lo), at(B, b, lo), at(B, b, hi), at(B, a, hi)], [dx, 0, dz], 50 + a, 50 + b);
  for (const [v, s] of [[a, -1], [b, 1]]) wall([at(F, v, lo), at(B, v, lo), at(B, v, hi), at(F, v, hi)], [tx * s, 0, tz * s], 0.6, 1); quad([at(F, a, hi), at(F, b, hi), at(B, b, hi), at(B, a, hi)], [0, 1, 0], gray, 5, [[0, 1], [1, 1], [1, 1], [0, 1]]);
  // The floor, a finger over the ground beside it.
  const Y = 0.02, fl = m.floor; for (let k = 0; k + 4 < fl.length; k += 4) { const [u, a0, a1, a2, w, b0, b1, b2] = fl.slice(k, k + 8), two = m.e > 2.6, x = v => 20 + (two ? Math.abs(v) - m.e / 2 : v); if (u > -m.len - 0.01) for (const [v0, v1, p0, p1, q0, q1] of [[-m.e, 0, a0, a1, b0, b1], [0, m.e, a1, a2, b1, b2]]) quad([at(u, v0, p0 + Y), at(u, v1, p1 + Y), at(w, v1, q1 + Y), at(w, v0, q0 + Y)], [0, 1, 0], slab, 7, [[u + 60, x(v0)], [u + 60, x(v1)], [w + 60, x(v1)], [w + 60, x(v0)]]); }
  const g = new THREE.BufferGeometry(); for (const [n, v, k] of [["position", pos, 3], ["uv", uvs, 2], ["color", col, 3], ["pat", pat, 1]]) g.setAttribute(n, new THREE.Float32BufferAttribute(v, k)); g.computeVertexNormals();
  return g;
}

// The steel rail along the top of a rough stone wall: a pipe on short posts every 2.4 m, as wallGeometry's own attributes.
function topRail(r) {
  const n = r.pts.length, tops = r.pts.map(([x, z, h]) => standAt(x, z) + h), parts = [], c = new THREE.Color(KIND_COL[4]);
  const bar = (a, b, rad) => {
    const d = new THREE.Vector3().subVectors(b, a), len = d.length(); if (len < 0.02) return;
    const g = new THREE.CylinderGeometry(rad, rad, len, 6, 1, true).toNonIndexed();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    parts.push(g);
  };
  const at = (k, up) => new THREE.Vector3(r.pts[k][0], tops[k] + up, r.pts[k][1]);
  let since = 9;
  for (let k = 0; k < n; k++) {
    if (k) { bar(at(k - 1, 0.16), at(k, 0.16), 0.024); since += at(k, 0).distanceTo(at(k - 1, 0)); }
    if (since >= 2.4 || k === n - 1) { bar(at(k, -0.05), at(k, 0.16), 0.018); since = 0; }
  }
  if (!parts.length) return null;
  const g = mergeGeometries(parts), m = g.attributes.position.count;
  parts.forEach(p => p.dispose());
  g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: m * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]), 3));
  g.setAttribute("pat", new THREE.Float32BufferAttribute(new Array(m).fill(5), 1));
  return g;
}

// The wall's surface by pattern: concrete panels with joints every 2.4 m, coursed stone, brick, hedge leaves, steel.
// Each fades to its average before its lines are a pixel or two apart.
function wallMaterial() {
  // (vertexColors off: the colour is read in the node; with it on it was multiplied in twice, and pale concrete drew near black)
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0 });
  m.colorNode = Fn(() => {
    const base = attribute("color", "vec3"), pat = attribute("pat", "float"), u = uv().x, v = uv().y;
    const fw = max(fwidth(u), fwidth(v)).max(1e-4);
    // A joint: 1 within w of a multiple of the period.
    const joint = (coord, period, w) => { const d = abs(fract(coord.div(period).add(0.5)).sub(0.5)).mul(period); return smoothstep(w, w.add(fw), d).oneMinus().mul(smoothstep(period * 0.12, period * 0.25, fw).oneMinus()); };
    const hash = (a, b) => fract(sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453));
    // concrete: panel joints and a slight tone per panel
    const panel = floor(u.div(2.4)), conc = base.mul(float(0.84).add(hash(panel, float(1)).mul(0.1))).mul(smoothstep(0.2, 0.75, v).mul(0.16).add(0.84)).mul(joint(u, 2.4, float(0.012)).mul(0.35).oneMinus());
    // stone: 0.3 m courses, blocks 0.6 m staggered each course
    const course = floor(v.div(0.3)), su = u.add(course.mul(0.3)), stoneTone = float(0.95).add(hash(floor(su.div(0.6)), course).mul(0.1));
    const stone = base.mul(stoneTone).mul(max(joint(v, 0.3, float(0.008)), joint(su, 0.6, float(0.008))).mul(0.22).oneMinus());
    // brick: 0.086 m courses, 0.23 m bricks, stretcher bond
    const bc = floor(v.div(0.086)), bu = u.add(bc.mul(0.115)), brickTone = float(0.85).add(hash(floor(bu.div(0.23)), bc).mul(0.25));
    const brick = mix(base.mul(brickTone), vec3(0.55, 0.52, 0.47), max(joint(v, 0.086, float(0.005)), joint(bu, 0.23, float(0.005))).mul(0.7));
    // hedge: leafy mottle
    // (from the shared noise: squares of 7 cm read as building blocks)
    const hedge = base.mul(float(0.82).add(noise2(vec2(u.mul(34), v.mul(34).add(u.mul(9)))).x.mul(0.42)).add(noise2(vec2(u.mul(5), v.mul(7))).y.mul(0.2))).mul(smoothstep(0.1, 0.7, v).mul(0.4).add(0.6));
    const steel = base;
    // rubble: stones 15 to 45 cm on a jittered grid, tan, brown and grey, in pale mortar (the two nearest centres, as in grounddetail.js)
    const rubble = Fn(() => {
      const q = vec2(u.div(0.36), v.div(0.27)).add(noise2(vec2(u.mul(1.3), v.mul(1.3))).mul(0.3)).toVar(), cell = floor(q), f1 = float(9).toVar(), f2 = float(9).toVar(), tone = float(0).toVar();
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const o = cell.add(vec2(a, b)), h = hash(o.x.add(17), o.y.add(5)), c = o.add(vec2(h, hash(o.x.add(3), o.y.add(41))).mul(0.8).add(0.1)), d = q.sub(c).length();
        If(d.lessThan(f1), () => { f2.assign(f1); f1.assign(d); tone.assign(h); }).ElseIf(d.lessThan(f2), () => { f2.assign(d); });
      }
      const near = smoothstep(0.05, 0.14, fw).oneMinus(), e = f2.sub(f1), gap = smoothstep(0.05, float(0.13).add(fw.mul(3)), e);
      const hue = mix(mix(vec3(0.72, 0.66, 0.62), vec3(1.22, 1.08, 0.9), fract(tone.mul(7.3))), vec3(1.12, 0.82, 0.6), smoothstep(0.78, 0.82, tone));
      const stoneCol = hue.mul(smoothstep(0, 0.5, e).mul(0.25).add(0.8));
      return base.mul(mix(vec3(0.96), mix(vec3(1.12, 1.1, 1.06), stoneCol, gap), near));
    })();
    // a ramp's floor: cast in bays, grooved across for grip, darker where the wheels run; wet when it rains
    const run = v.sub(20), tyre = smoothstep(0.12, 0.34, abs(abs(run).sub(0.8))).oneMinus().mul(0.14), ramp = base.mul(float(0.9).add(hash(floor(u.div(3)), float(7)).mul(0.12))).mul(joint(u, 0.15, float(0.022)).mul(0.24).oneMinus()).mul(joint(u, 3, float(0.014)).mul(0.4).oneMinus()).mul(tyre.oneMinus()).mul(noise2(vec2(u.mul(0.6), v.mul(0.6))).x.mul(0.12).add(1)).mul(uRainWet.mul(0.42).oneMinus());
    return select(pat.greaterThan(6.5), ramp, select(pat.lessThan(1.5), conc, select(pat.lessThan(2.5), stone, select(pat.lessThan(3.5), brick, select(pat.lessThan(4.5), hedge, select(pat.lessThan(5.5), steel, rubble))))));
  })();
  m.roughnessNode = float(0.88).sub(step(6.5, attribute("pat", "float")).mul(uRainWet).mul(0.45));
  return m;
}

// A fence panel, in a unit cell: x 0–1 along the step (scaled by the instance to the step's length), y 0–1 up
// (scaled to the fence's height), z across in metres. near: every picket (16 a cell, about 12 cm apart on a 2 m
// step), board or mesh; far: the post and the rails, with a fill quad (geometry group 1) where the pickets are.
const panelCache = new Map();
function panelGeometry(s, near) {
  const key = s + (near ? "n" : "f");
  if (panelCache.has(key)) return panelCache.get(key);
  const frame = [], fill = [];
  const box = (x0, x1, y0, y1, t) => new THREE.BoxGeometry(x1 - x0, y1 - y0, t).translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
  frame.push(box(0, 0.025, 0, 1.03, 0.07));                       // the post at the start
  if (s === 1) {                                                   // steel palisade
    frame.push(box(0, 1, 0.86, 0.885, 0.035), box(0, 1, 0.1, 0.125, 0.035));
    if (near) for (let k = 0; k < 16; k++) { const x = (k + 0.5) / 16; frame.push(box(x - 0.008, x + 0.008, 0.03, 0.97, 0.018)); }
    else fill.push(new THREE.PlaneGeometry(1, 0.94).translate(0.5, 0.5, 0));
  } else if (s === 2) {                                            // chain-link mesh on a pipe frame
    frame.push(box(0, 1, 0.97, 1, 0.045), box(0, 1, 0.02, 0.04, 0.03));
    fill.push(new THREE.PlaneGeometry(1, 0.95).translate(0.5, 0.5, 0));
  } else if (s === 3) {                                            // timber paling
    frame.push(box(0, 1, 0.02, 0.99, 0.022));
  } else if (s === 4) {                                            // glass balustrade: a top rail and glass
    frame.push(box(0, 1, 0.97, 1, 0.05));
    fill.push(new THREE.PlaneGeometry(0.97, 0.9).translate(0.5, 0.5, 0));
  }
  for (const g of [...frame, ...fill]) { g.deleteAttribute("normal"); }
  const parts = [...frame.map(g => g.toNonIndexed()), ...fill.map(g => g.toNonIndexed())];
  for (const g of parts) g.computeVertexNormals();
  let geo;
  if (near && s !== 2 && s !== 4) geo = mergeGeometries(parts);
  else {
    // Two groups: the frame (material 0) and the fill (material 1).
    const f = mergeGeometries(parts.slice(0, frame.length)), q = fill.length ? mergeGeometries(parts.slice(frame.length)) : null;
    geo = q ? mergeGeometries([f, q], true) : f;
    if (!q) { geo.clearGroups(); geo.addGroup(0, Infinity, 0); }
  }
  panelCache.set(key, geo);
  return geo;
}
const postGeometry = () => new THREE.BoxGeometry(0.06, 1.03, 0.07).translate(0, 0.515, 0);

const FENCE_COL = { 1: 0x24282b, 2: 0x6f7477, 3: 0x7d6b55, 4: 0x6c7377 };
let matCache = null;
function fenceMaterials() {
  if (matCache) return matCache;
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0.3, ...o });
  // The fill's coverage: how much of the panel the pickets, mesh or boards take, seen from where they are a blur.
  const fill = (color, opacity, o = {}) => std({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, ...o });
  const near = {
    1: std({ color: FENCE_COL[1] }),
    3: (() => {
      const m = std({ color: FENCE_COL[3], roughness: 0.9, metalness: 0 });
      // Boards 0.1 m wide with dark gaps, along the panel by its length.
      m.colorNode = Fn(() => {
        const u = uv().x.mul(attribute("len", "float")), f = abs(fract(u.div(0.1)).sub(0.5)), fw = fwidth(u).max(1e-4).mul(10);
        const gap = smoothstep(0.47, 0.49, f).mul(smoothstep(0.25, 0.5, fw).oneMinus());
        const tone = float(0.88).add(fract(sin(floor(u.div(0.1)).mul(91.7)).mul(4375.5)).mul(0.22));
        return vec3(0.49, 0.42, 0.33).mul(tone).mul(gap.mul(0.55).oneMinus());
      })();
      return m;
    })(),
  };
  const frame = std({ color: FENCE_COL[1] });
  // Chain-link: diamond wires about 6 cm apart, cut out where there is no wire; a grey haze when they blur.
  const meshFill = std({ color: FENCE_COL[2], side: THREE.DoubleSide, transparent: true, depthWrite: false });
  meshFill.opacityNode = Fn(() => {
    const u = uv().x.mul(attribute("len", "float")), v = uv().y.mul(1.7), fw = max(fwidth(u), fwidth(v)).max(1e-4);
    const d1 = abs(fract(u.add(v).div(0.06)).sub(0.5)), d2 = abs(fract(u.sub(v).div(0.06)).sub(0.5));
    const wire = max(smoothstep(0.42, 0.47, d1), smoothstep(0.42, 0.47, d2));
    return mix(wire.mul(0.9), float(0.3), smoothstep(0.006, 0.02, fw));
  })();
  const glass = std({ color: 0x9fb5bd, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
  near[2] = [frame, meshFill];
  near[4] = [frame, glass];
  return (matCache = {
    near, frame,
    fill: { 1: fill(FENCE_COL[1], 0.28), 2: meshFill, 3: fill(FENCE_COL[3], 0.9), 4: glass },
  });
}

// Footprints walkers keep clear of (people.js), as rings in local metres: a metre-wide band along each fence and
// wall run (the clearance raster is 1 m, so anything thinner can fall between its squares).
export function edgeSolids() {
  const E = city.data?.edges; if (!E) return [];
  const out = [];
  const band = (x0, y0, x1, y1, w) => { const L = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / L * w, ny = (x1 - x0) / L * w; out.push([x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny]); };
  for (const w of E.walls || []) for (let k = 0; k < w.p.length / 3 - 1; k++) band(w.p[3 * k], w.p[3 * k + 1], w.p[3 * k + 3], w.p[3 * k + 4], Math.max(0.5, w.t / 2 + 0.2));
  // (Nobody strolls down a car park's ramp.)
  for (const r of E.ramps || []) { const [dx, dy] = r.d, at = (u, v) => [r.x + dx * u - dy * v, r.y + dy * u + dx * v]; if (r.floor.length) out.push([...at(-r.len - 0.5, -r.e), ...at(-r.len - 0.5, r.e), ...at(0, r.e), ...at(0, -r.e)]); }
  const gates = E.gates || [];
  const inGate = (x, y) => { for (let k = 0; k < gates.length; k += 6) if (gates[k + 4] === 1 && Math.hypot(gates[k] - x, gates[k + 1] - y) < gates[k + 5] / 2 + 0.6) return true; return false; };
  for (const f of E.fences || []) for (let k = 0; k < f.p.length / 2 - 1; k++) {
    const x0 = f.p[2 * k], y0 = f.p[2 * k + 1], x1 = f.p[2 * k + 2], y1 = f.p[2 * k + 3];
    if (!inGate((x0 + x1) / 2, (y0 + y1) / 2)) band(x0, y0, x1, y1, 0.5);
  }
  return out;
}
// For console checks.
export const edgesState = () => ({ blocks: fenceBlocks.length, near: fenceBlocks.filter(b => b.near[0]?.visible).length, far: fenceBlocks.filter(b => b.far[0]?.visible).length });
