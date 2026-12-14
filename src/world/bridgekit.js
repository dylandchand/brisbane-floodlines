// Shared kit for the named river bridges drawn by hand over the decks bridges.js lays (src/world/signature/*.js).
// Every piece is a non-indexed BufferGeometry with position, normal and color (no uv), so bridges.js can merge it
// with the decks into one mesh (MeshStandardNodeMaterial, vertex colours, double-sided, casting shadows).
//
// Coordinates: local metres (x east, y south from the tile's north-west corner) for plan positions; world space for
// geometry, [x − ox, height, y − oz]. Heights in the view: a segment's drawn deck Y already carries the view's lift
// (terrain is stretched by W.vex); `lift` at a point is Y − deck (m AHD), so a height in m AHD h is drawn at h + lift.
import * as THREE from "three/webgpu";

const up = new THREE.Vector3(0, 1, 0);
export const C = hex => new THREE.Color(hex);
export const HAT = 1.5;                                  // highest astronomical tide, m AHD: "the river" in heights

export function paint(g, c) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) { a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute("uv");
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}
// A round member from a to b (world [x, y, z]), radius r0 at a tapering to r1 at b.
export function member(a, b, r0, r1, c, sides = 6) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, L, sides, 1, false).toNonIndexed();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize()));
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return paint(g, c);
}
// A box member from a to b, w wide and h deep; `roll` turns it about its own axis (0: h vertical where it can be).
export function beam(a, b, w, h, c, roll = 0) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const g = new THREE.BoxGeometry(w, h, L).toNonIndexed();
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), d, Math.abs(d.y) / L > 0.99 ? new THREE.Vector3(1, 0, 0) : up);
  g.rotateZ(roll); g.applyMatrix4(m);
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return paint(g, c);
}
// A vertical prism over a plan polygon (world [x, z] pairs) from y0 to y1.
export function slab(ring, y0, y1, c) {
  const sh = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: false }).toNonIndexed();
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  return paint(g, c);
}
// Triangles from a flat list of world points (9 numbers a triangle), one colour.
export function tris(pos, c) {
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals(); return paint(g, c);
}
// A strip between two rows of world points (each [x, y, z]), as triangles; both rows the same length.
export function strip(A, B, c) {
  const pos = [];
  for (let i = 0; i < A.length - 1; i++) pos.push(...A[i], ...B[i], ...B[i + 1], ...A[i], ...B[i + 1], ...A[i + 1]);
  return tris(pos, c);
}
// A pier: an oval column under a point, from the drawn bed to `top`, `a` m along the deck and `b` across.
export function pier(p, bed, top, a, b, c, sides = 20) {
  const g = new THREE.CylinderGeometry(1, 1, top - bed, sides).toNonIndexed(); g.scale(b / 2, 1, a / 2);
  g.rotateY(-Math.atan2(p.dy, p.dx) + Math.PI / 2); g.translate(p.wx, (top + bed) / 2, p.wz);
  return paint(g, c);
}

// Walk along one segment: at(q) gives, at arc length q (clamped), the plan point x, y (local), world wx, wz, drawn
// deck Y, deck (m AHD), lift, half width h, direction dx, dy (unit, local) and wet (over the river). side(p, sgn, off,
// y) is the world point off metres to the left (sgn +1) or right (−1) of the line at p, at height y.
export function along(seg, ox, oz) {
  const { xs, ys, s, Y, deck, hw, wet } = seg, N = xs.length;
  const at = q => {
    let k = 1; while (k < N - 1 && s[k] < q) k++;
    const t = Math.max(0, Math.min(1, (q - s[k - 1]) / Math.max(1e-6, s[k] - s[k - 1])));
    const x = xs[k - 1] + (xs[k] - xs[k - 1]) * t, y = ys[k - 1] + (ys[k] - ys[k - 1]) * t;
    const L = Math.hypot(xs[k] - xs[k - 1], ys[k] - ys[k - 1]) || 1;
    const Yq = Y[k - 1] + (Y[k] - Y[k - 1]) * t, dq = deck[k - 1] + (deck[k] - deck[k - 1]) * t;
    return { x, y, wx: x - ox, wz: y - oz, Y: Yq, deck: dq, lift: Yq - dq, h: hw[k - 1] + (hw[k] - hw[k - 1]) * t,
      dx: (xs[k] - xs[k - 1]) / L, dy: (ys[k] - ys[k - 1]) / L, wet: !!(wet[k - 1] && wet[k]), k };
  };
  const side = (p, sgn, off, y) => [p.wx - p.dy * sgn * off, y, p.wz + p.dx * sgn * off];
  // The river runs along the segment: [first, last] arc length over water, or null.
  const w0 = wet.indexOf(true), w1 = wet.lastIndexOf(true);
  const river = w0 < 0 ? null : [s[w0], s[w1]];
  return { at, side, len: s[N - 1], river };
}
