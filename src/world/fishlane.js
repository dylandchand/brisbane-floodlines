// Fish Lane, South Brisbane, as people know it: the dark lattice beam with its name across the Grey Street end, brown paving with a blue
// stream winding down it, blue hexagons on the asphalt farther on with a pale ribbon through them, timber posts, strings of lights.
//
// Seen in openly licensed photographs (Wikimedia Commons, 2018 to 2020, looked at only): "The Grey Street end of Fish Lane …", "Fish Lane and
// the railway viaduct …", "Fish Lane, South Brisbane, 2020" 01 and 02. The paint on the real lane is an artwork of 2017 by Elizabeth Woods and
// Kevin Leong; this is a plain pattern of the same kind, not a copy of it, and the murals are left out. Made up: how the stream winds, where
// each post stands and where each string hangs. The scene shows the city of today in every flood, so they are there in 1974 and 2011 too.
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { groundAt } from "./layout.js";
import { standAt, kerbAt } from "./kerb.js";
import { MIRROR_SKIP } from "../render/engine.js";
import { hideBeyond } from "./farview.js";
import { kit, C } from "./mainwalk/kit.js";

export const laneOn = !new URLSearchParams(location.search).has("nolane");

// Its own axes, world metres: u down the lane from Grey Street, v to the right of that way, from the mapped middle line.
const AXIS = [-0.8591, 0.5118], FIRST = [-782, 152], SECOND = [-873, 213];
const P = (O, u, v) => [O[0] + AXIS[0] * u - AXIS[1] * v, O[1] + AXIS[1] * u + AXIS[0] * v];
// The walls either side of the first block (buildings.json): v on the left, v on the right, over u 12 … 42.
const LEFT = -2.65, RIGHT = 3.7;

// Timber posts 0.22 m behind the kerb of the first block, where the wall leaves room for one: [x, z] (seen.js adds them to the street's bollards).
export const lanePosts = !laneOn ? [] : [[-792.8, 160.24], [-795.01, 156.55], [-797.13, 162.76], [-799.33, 159.06], [-801.27, 165.57], [-803.78, 161.36], [-805.31, 168.56]];

// Strings of lights from wall to wall: [x0, z0, height, x1, z1, height] above the lane. In the first block they zigzag, farther on they
// cross now and then.
export const laneStrings = !laneOn ? [] : [
  ...[[14.5, 19], [23.5, 19], [23.5, 28.5], [33, 28.5], [33, 38], [41.5, 38]].map(([a, b], k) => [...P(FIRST, a, LEFT), 6.6 + (k % 3) * 0.2, ...P(FIRST, b, RIGHT), 6.9 - (k % 2) * 0.25]),
  ...[63, 71, 79, 87].map((u, k) => [...P(SECOND, u, -2.55), 6.8 + (k % 2) * 0.3, ...P(SECOND, u + 3.5, 3.75), 6.6]),
];

// The paint and paving: one mesh lying on the road, its `uv` in metres along and across; the hexagons' begins at u = 200 (roadpaint.js
// laneArt draws both). Kept to the road between its kerbs.
export function buildLaneArt(group, material) {
  if (!laneOn || S.scene !== "cbd") return null;
  const pos = [], uv = [], STEP = 1;
  const strip = (O, u0, u1, shift, half, c) => {                                 // c: the road's middle there
    // The road's two edges at u, from its kerbs; `half`: no wider than this from its middle.
    const edge = u => {
      const e = [-1, 1].map(s => { let v = 0.5; while (Math.abs(v) < 5) { const k = kerbAt(...P(O, u, v + s * 0.1)); if (k === null || k > -0.03) break; v += s * 0.1; } return v; });
      const m = (e[0] + e[1]) / 2; return [Math.max(e[0], m - half), Math.min(e[1], m + half), m];
    };
    let a = edge(u0);
    for (let u = u0; u < u1 - 0.01; u += STEP) {
      const b = edge(u + STEP), wide = Math.max(a[1] - a[0], b[1] - b[0]), n = Math.max(1, Math.ceil(wide / 1.3));
      if (Math.min(a[1] - a[0], b[1] - b[0]) > 0.6) for (let i = 0; i < n; i++) {
        const q = [[u, a, i], [u + STEP, b, i], [u + STEP, b, i + 1], [u, a, i + 1]].map(([w, e, k]) => { const v = e[0] + (e[1] - e[0]) * k / n, [x, z] = P(O, w, v); return [x, standAt(x, z) + 0.045, z, w + shift, v - c]; });
        for (const k of [0, 2, 1, 0, 3, 2]) { pos.push(q[k][0], q[k][1], q[k][2]); uv.push(q[k][3], q[k][4]); }
      }
      a = b;
    }
  };
  strip(FIRST, 8, 101, 0, 4.5, 0.6);
  strip(SECOND, 8, 103, 200, 2.5, -0.15);
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, material);
  mesh.name = "fish lane"; mesh.receiveShadow = true; mesh.layers.set(MIRROR_SKIP); mesh.renderOrder = 0.5;      // after the road, before the shade under cars (1) and the water (2)
  group.add(mesh); hideBeyond(mesh, 420);
  return mesh;
}

// The name across the Grey Street end, for the landmarks' mesh: { main, fine }.
export function buildLaneSign(low) {
  if (!laneOn || S.scene !== "cbd") return null;
  const U = 12.4, [mx, mz] = P(FIRST, U, 0.5), K = kit(groundAt(mx, mz), 5, Math.atan2(AXIS[1], AXIS[0]), low);
  const steel = K.plain(C("#1f2326")), mesh = K.plain(C("#33393d")), white = K.plain(C("#f4f3ee"));
  const a = P(FIRST, U, LEFT - 0.1), b = P(FIRST, U, RIGHT + 0.1), F = K.front(a, b, P(FIRST, U + 20, 0.5)), L = F.L, mid = L / 2;
  const at = (s, y, o = 0) => { const [x, z] = F.xz(s, o); return [x, y, z]; };
  // Two chords and uprights from wall to wall, a taller panel in the middle, a lattice between: [from, to, foot, head].
  for (const [s0, s1, y0, y1] of [[0, mid - 1.95, 6.25, 6.78], [mid - 1.95, mid + 1.95, 6.16, 6.92], [mid + 1.95, L, 6.25, 6.78]]) {
    for (const y of [y0, y1]) K.beam(at(s0, y), at(s1, y), 0.09, 0.07, steel);
    for (const s of [s0 + 0.035, s1 - 0.035]) K.beam(at(s, y0), at(s, y1), 0.08, 0.07, steel);
    const h = y1 - y0, n = Math.round((s1 - s0) / (h / 3));
    if (y0 < 6.2) continue;                                                     // the middle has its sheet
    if (!low) for (let i = -3; i < n; i++) for (const k of [0, 1]) {            // both ways, cut at the panel's ends
      let p = [s0 + i * h / 3, y0], q = [s0 + (i + 3) * h / 3, y1];
      if (p[0] < s0) p = [s0, y0 + (s0 - p[0])]; if (q[0] > s1) q = [s1, y1 - (q[0] - s1)];
      if (q[0] - p[0] < 0.05) continue;
      const flip = y => k ? y0 + y1 - y : y; K.beam(at(p[0], flip(p[1])), at(q[0], flip(q[1])), 0.014, 0.014, mesh, K.fine);
    }
    else F.rect(s0, s1, y0, y1, 0, mesh);
  }
  // Behind the letters a dark sheet: the real lattice is close enough to read as one, and white letters on an open one are lost against the pale wall.
  F.box(mid - 1.9, mid + 1.9, 6.19, 6.89, K.plain(C("#171a1c")), -0.02, 0.02, { back: true });
  F.text("FISH LANE", mid, 6.31, 0.46, white, { o: 0.07, w: 0.09, gap: 0.4, run: K.rest });
  return { main: K.rest.geometry(), fine: K.fine.count ? K.fine.geometry() : null };
}
