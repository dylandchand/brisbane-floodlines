// The CBD's landmarks, modelled by hand in code: Brisbane City Hall (clock tower, portico, auditorium dome), Treasury,
// Customs House (dome), Parliament House (mansards), St Stephen's Cathedral (twin spires), Brisbane Square,
// 1 William Street, Riparian Plaza, Queen's Wharf's towers and Sky Deck, QPAC, GOMA and The Mansions (arcades).
//
// Each landmark stands on its real OSM outline (buildings.json) and takes its proportions from facts: heights and
// positions of towers, domes, spires and roof ridges read off the State's 2019 LiDAR roof surface
// (data-raw/cbd/roofs-1m.bin, read offline; the numbers are written in below), storeys, heights and forms from
// Wikipedia and Wikidata. A likeness in massing and rhythm, not in every ornament: no textures, no downloaded models.
// Facades use the city's own facade material (city.js), so windows, night lights and wet walls work as on any
// building; domes, columns, spires and the like are plain style (no windows) in their own colours.
//
// city.js skips every index in LANDMARKS (the outlines and their tiers and parts); the flow model never sees any of
// this (its walls are the outline cells, as before). Each landmark's main roofs are one run of vertices in this mesh,
// registered with city.js (addRoof), so a landmark with water at the door turns magenta like any other building.
import { addClock, forgetClocks, buildHands } from "./clockhands.js";
import { WALLS_AT } from "../render/engine.js";
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { S } from "../sim/solver.js";
import { W, groundAt } from "./layout.js";
import { facadeMaterial, facadeMats, useFacade, shopAttrs, addRoof, rhythm } from "./city.js";
import { releaseLater } from "../render/release.js";
import { findWalk, buildHand, buildFine, buildShrine, buildSign } from "./mainwalk/index.js";
import { whole } from "./pace.js";

// Indices into buildings.json drawn here instead of by city.js: each landmark's outline(s), and their tiers and parts.
export const LANDMARKS = new Set();
let data = null, mesh = null, found = [];
export const landmarks = { get mesh() { return mesh; } };

// Which outlines are which, by their OSM names. `with`: other outlines drawn as part of the same landmark.
const SPECS = [
  { key: "cityhall", name: "Brisbane City Hall", with: ["Brisbane City Hall Clock Tower"] },
  { key: "treasury", name: "Treasury Building" },
  { key: "customs", name: "Customs House" },
  { key: "parliament", name: "Parliament House" },
  { key: "cathedral", name: "Cathedral of Saint Stephen" },
  { key: "square", name: "Brisbane Square" },
  { key: "william", name: "One William Street", with: ["One William Street (1WS)"] },
  { key: "riparian", name: "Riparian Plaza" },
  { key: "wharf", name: "Queen's Wharf", with: ["Rosewood and Dorsett", "Queen's Wharf Residences", "The Star Grand"] },
  { key: "qpac", name: "Queensland Performing Arts Centre" },
  { key: "goma", name: "Gallery of Modern Art" },
  { key: "mansions", name: "The Mansions" },
];

export function setLandmarkData(d) {
  data = d; LANDMARKS.clear(); found = [];
  const bs = d?.buildings;
  if (!bs) return;
  for (const sp of SPECS) {
    const names = [sp.name, ...(sp.with || [])];
    const ks = [];
    bs.forEach((b, k) => { if (names.includes(b.name) && b.of == null && !(b.part && !names.includes(b.name))) ks.push(k); });
    const outlines = ks.filter(k => !bs[k].part || sp.with?.includes(bs[k].name));
    if (!outlines.length) continue;
    const all = new Set(ks);
    // Tiers (of an outline here) and building:parts standing inside one.
    bs.forEach((t, i) => {
      if (t.of != null && all.has(t.of)) all.add(i);
      else if (t.part && t.of == null && ks.some(k => !bs[k].part && inRing(t.rings[0][0], t.rings[0][1], bs[k].rings[0]))) all.add(i);
    });
    for (const k of all) LANDMARKS.add(k);
    found.push({ ...sp, ks: [...all], main: ks.find(k => bs[k].name === sp.name) ?? ks[0] });
  }
  for (const w of findWalk(d)) { for (const k of w.skip) LANDMARKS.add(k); found.push(w); }   // the main walks' buildings (mainwalk/index.js)
}

function inRing(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1])) c = !c;
  return c;
}

// ---- Colours (sRGB) ----
const C = s => new THREE.Color(s);
const SANDSTONE = C("#d2bd93"), HELIDON = C("#d8c6a0"), TUFF = C("#b39886"), FREESTONE = C("#cdb995"), GRANITE = C("#9a968f");
const COPPER = C("#5f907b"), COPPER_DARK = C("#4f7466"), SLATE = C("#5b6166"), IRON = C("#7c8580"), LEAD = C("#8d9293");
const CREAM = C("#ece3cd"), WHITE = C("#e9e8e3"), CONCRETE = C("#cbbfa9"), GIBSON = C("#c9b49a"), DARK = C("#2c3135");
const FACE = C("#f1ead8"), HANDS = C("#1d2226"), GLASS_BLUE = C("#5f7a8c"), GLASS_GREY = C("#74838c"), GLASS_BRONZE = C("#8a7a63");
const WHARF = ["Rosewood and Dorsett", "Queen's Wharf Residences", "The Star Grand", "Queen's Wharf"];
const FACADE = { plain: -1, glass: 0, heritage: 3 }, FLAG = { arched: 2, ashlar: 4 };

// ---- Geometry kit. Coordinates in local metres (x east, y south, as buildings.json) and heights in metres above
// the landmark's ground; world X = x − ox, Z = y − oz, Y = ground + h. Every piece carries the facade attributes.
function kit(ground) {
  const ox = data.meta.width / 2, oz = data.meta.height / 2;
  const roof = [], rest = [];
  // A piece: a non-indexed geometry with positions and normals, and how to paint it.
  const add = (g, o) => {
    g = g.index ? g.toNonIndexed() : g;
    g.deleteAttribute("uv"); g.clearGroups();
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count, col = new Float32Array(n * 3), fa = new Float32Array(n * 3), fb = new Float32Array(n * 4);
    const c = o.col, style = o.style ?? FACADE.plain, top = ground + (o.top ?? 0);
    for (let v = 0; v < n; v++) {
      col.set([c.r, c.g, c.b], v * 3);
      fa.set([ground + (o.base ?? 0), top, style], v * 3);
      fb.set([o.storey ?? 3.5, 0, 0, o.flags ?? 0], v * 4);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("facade", new THREE.BufferAttribute(fa, 3));
    g.setAttribute("facade2", new THREE.BufferAttribute(fb, 4));
    const rh = rhythm(style, {}), fc = new Float32Array(n * 4);   // city.js's facade3: glass share and window rhythm by style
    for (let v = 0; v < n; v++) fc.set([rh.gs, rh.bay, rh.ww, rh.wh], v * 4);
    g.setAttribute("facade3", new THREE.BufferAttribute(fc, 4));
    g.setAttribute("street", new THREE.BufferAttribute(new Float32Array(n).fill(ground + (o.base ?? 0)), 1));
    (o.roof ? roof : rest).push(g);
  };
  const P = (x, y, h) => new THREE.Vector3(x - ox, ground + h, y - oz);
  // Faces from polygons (each a list of world points), turned outward from `inside` (a world point).
  const faces = (polys, inside) => {
    const pos = [];
    for (let poly of polys) {
      poly = poly.filter((p, i) => !p.equals(poly[(i + 1) % poly.length]));
      if (poly.length < 3) continue;
      const nrm = new THREE.Vector3().subVectors(poly[1], poly[0]).cross(new THREE.Vector3().subVectors(poly[2], poly[0]));
      const mid = poly.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(poly.length);
      if (nrm.dot(mid.sub(inside)) < 0) poly = poly.slice().reverse();
      for (let i = 1; i + 1 < poly.length; i++) for (const p of [poly[0], poly[i], poly[i + 1]]) pos.push(p.x, p.y, p.z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  };
  const centre = ring => { let x = 0, y = 0; const m = ring.length / 2; for (let i = 0; i < ring.length; i += 2) { x += ring[i]; y += ring[i + 1]; } return [x / m, y / m]; };
  const K = {
    ox, oz, P, faces, centre, piece: add,
    // An outline (flat [x, y, …]) from h0 to h1: walls in `o`, the top cap as roof (o.cap: its colour; o.capRoof false:
    // not part of the roof that turns magenta). o.topAt(x, y): a sloping top instead of a level one.
    prism(ring, h0, h1, o) {
      const pts = []; for (let i = 0; i < ring.length; i += 2) pts.push(new THREE.Vector2(ring[i] - ox, -(ring[i + 1] - oz)));
      if (THREE.ShapeUtils.area(pts) < 0) pts.reverse();
      let g;
      try { g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: h1 - h0, bevelEnabled: false, curveSegments: 1 }); } catch { return; }
      g.rotateX(-Math.PI / 2); g.translate(0, ground + h0, 0);
      if (o.topAt) {
        const a = g.attributes.position;
        for (let v = 0; v < a.count; v++) if (a.getY(v) > ground + h0 + 0.01) a.setY(v, ground + o.topAt(a.getX(v) + ox, a.getZ(v) + oz));
        g.computeVertexNormals();
      }
      const caps = g.groups.find(x => x.materialIndex === 0), sides = g.groups.find(x => x.materialIndex === 1);
      const pick = grp => { const s = new THREE.BufferGeometry(); for (const k of ["position", "normal"]) { const a = g.attributes[k]; s.setAttribute(k, new THREE.BufferAttribute(a.array.slice(grp.start * 3, (grp.start + grp.count) * 3), 3)); } return s; };
      if (sides) add(pick(sides), { ...o, top: o.top ?? h1 });
      if (caps && o.cap !== null) add(pick(caps), { col: o.cap || o.col, roof: o.capRoof !== false, top: h1 });
      g.dispose();
    },
    // A frame: origin [x, y], u along d, v to its left (x east, y south: v = (−d.y, d.x)).
    frame(o, d) {
      const L = Math.hypot(d[0], d[1]), ux = d[0] / L, uy = d[1] / L;
      return { o, ux, uy, at: (u, v) => [o[0] + ux * u - uy * v, o[1] + uy * u + ux * v],
        rect(u0, v0, u1, v1) { const a = this.at(u0, v0), b = this.at(u1, v0), c = this.at(u1, v1), d2 = this.at(u0, v1); return [...a, ...b, ...c, ...d2]; } };
    },
    box(F, u0, v0, u1, v1, h0, h1, o) { K.prism(F.rect(u0, v0, u1, v1), h0, h1, o); },
    // A roof over a rectangle in frame F (u0..u1 × v0..v1) from eaves h0: rising to h1 with its top inset by `inset`
    // all round (a hip roof when the inset reaches half the short side, a mansard or frustum otherwise), or a gable
    // (gable: "u" or "v", the ridge's direction) whose end triangles are walls in `wall`.
    roofOver(F, u0, v0, u1, v1, h0, h1, o) {
      const q = (u, v, h) => P(...F.at(u, v), h);
      const mid = q((u0 + u1) / 2, (v0 + v1) / 2, (h0 + h1) / 2 - 0.5);
      const base = [q(u0, v0, h0), q(u1, v0, h0), q(u1, v1, h0), q(u0, v1, h0)];
      let top;
      if (o.gable === "u") { const vm = (v0 + v1) / 2; top = [q(u0, vm, h1), q(u1, vm, h1), q(u1, vm, h1), q(u0, vm, h1)]; }
      else if (o.gable === "v") { const um = (u0 + u1) / 2; top = [q(um, v0, h1), q(um, v0, h1), q(um, v1, h1), q(um, v1, h1)]; }
      else {
        const i = Math.min(o.inset ?? 1e9, (u1 - u0) / 2, (v1 - v0) / 2), iu = Math.min(i, (u1 - u0) / 2), iv = Math.min(i, (v1 - v0) / 2);
        top = [q(u0 + iu, v0 + iv, h1), q(u1 - iu, v0 + iv, h1), q(u1 - iu, v1 - iv, h1), q(u0 + iu, v1 - iv, h1)];
      }
      const slopes = [], ends = [];
      for (let k = 0; k < 4; k++) {
        const f = [base[k], base[(k + 1) % 4], top[(k + 1) % 4], top[k]];
        const tri = f.filter((p, i) => !p.equals(f[(i + 1) % 4])).length === 3;
        (o.gable && tri ? ends : slopes).push(f);
      }
      if (!o.gable && !top[0].equals(top[2])) slopes.push(top.slice());
      add(K.faces(slopes, mid), { col: o.col, roof: o.roof !== false, top: h1 });
      if (ends.length) add(K.faces(ends, mid), { col: o.wall || o.col, top: h1, style: FACADE.plain });
    },
    // A solid of revolution round (x, y): profile [[radius, h], …] from the bottom up.
    lathe(x, y, profile, o) {
      const g = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(Math.max(r, 1e-3), ground + h)), o.segs || 32);
      g.translate(x - ox, 0, y - oz);
      add(g.toNonIndexed(), { ...o, top: profile[profile.length - 1][1] });
    },
    // A column, cylinder or (r1 = 0) cone from h0 to h1; sides: 8 for spires, 10 for columns.
    cyl(x, y, r0, r1, h0, h1, o) {
      const g = new THREE.CylinderGeometry(r1, r0, h1 - h0, o.sides || 10, 1, false, o.turn || 0);
      g.translate(x - ox, ground + (h0 + h1) / 2, y - oz);
      add(g.toNonIndexed(), { ...o, top: h1 });
    },
    // A disc facing (nx, ny) at (x, y, h): clock faces, rose windows.
    disc(x, y, h, nx, ny, r, o) {
      const g = new THREE.CylinderGeometry(r, r, o.depth || 0.2, 24).rotateX(Math.PI / 2);
      g.rotateY(Math.atan2(nx, ny)); g.translate(x - ox, ground + h, y - oz);
      add(g.toNonIndexed(), { ...o, top: h + r });
    },
    // A clock's hands (clockhands.js turns them): the face's middle, the way it looks, each hand's size.
    clock(x, y, h, nx, ny, o) { addClock({ c: [x - ox, ground + h, y - oz], n: [nx, ny], ground, col: HANDS, ...o }); },
    // Along each wall of an outline at least `min` long: string courses at the floor lines, a cornice under the
    // parapet, and engaged columns (or pilasters) at the facade shader's own bay lines, so they stand between its
    // windows. o: { top, floors: [h, …], bay (the shader's heritage bay), cols: [from, to] or null, colEvery, colour }.
    dress(ring, o) {
      const pts = []; for (let i = 0; i < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
      const m = pts.length, only = o.edges;
      for (let e = 0; e < m; e++) {
        if (only && !only(e, pts[e], pts[(e + 1) % m])) continue;
        const [ax, ay] = pts[e], [bx, by] = pts[(e + 1) % m], L = Math.hypot(bx - ax, by - ay);
        if (L < (o.min ?? 6)) continue;
        const tx = (bx - ax) / L, ty = (by - ay) / L;
        let nx = ty, ny = -tx;
        if (inRing((ax + bx) / 2 + nx * 0.3, (ay + by) / 2 + ny * 0.3, ring)) { nx = -nx; ny = -ny; }
        const F = K.frame([ax, ay], [tx, ty]), s = nx * -ty + ny * tx > 0 ? 1 : -1;   // v side of the frame that is outward
        const out = (d0, d1) => s > 0 ? [d0, d1] : [-d1, -d0];
        for (const h of o.floors || []) { const [v0, v1] = out(-0.05, 0.28); K.box(F, -0.2, v0, L + 0.2, v1, h - 0.2, h + 0.15, { col: o.trim, cap: o.trim, capRoof: false }); }
        if (o.top) {
          let [v0, v1] = out(-0.05, 0.7); K.box(F, -0.6, v0, L + 0.6, v1, o.top - 1.9, o.top - 1.3, { col: o.trim, cap: o.trim, capRoof: false });
          [v0, v1] = out(-0.05, 0.25); K.box(F, -0.2, v0, L + 0.2, v1, o.top - 1.3, o.top, { col: o.trim, cap: o.trim, capRoof: false });
        }
        if (o.cols) {
          // u along the wall as the shader measures it (dot(xz, (−nz, nx)) in world metres): bay lines where u/bay is whole.
          const uOf = (x, y) => -ny * (x - ox) + nx * (y - oz), u0 = uOf(ax, ay), du = uOf(bx, by) - u0 > 0 ? 1 : -1;
          const every = o.colEvery || 1, first = Math.ceil((Math.min(u0, u0 + du * L) + 0.8) / o.bay), last = Math.floor((Math.max(u0, u0 + du * L) - 0.8) / o.bay);
          for (let n = first; n <= last; n++) {
            if (n % every) continue;
            const t = (n * o.bay - u0) * du, x = ax + tx * t + nx * 0.15, y = ay + ty * t + ny * 0.15;
            for (const [c0, c1] of o.cols) {
              // The lowest stands on a pedestal down to the ground there: on a sloping street it hung in the air.
              const foot = groundAt(x - ox, y - oz) - ground - 0.3, w = (o.colR || 0.38) * 1.35;
              if (c0 < 3 && foot < c0) { const Q = K.frame([x, y], [tx, ty]); K.box(Q, -w, -w, w, w, foot, c0, { col: o.trim, cap: o.trim, capRoof: false }); K.box(Q, -w - 0.08, -w - 0.08, w + 0.08, w + 0.08, c0 - 0.18, c0, { col: o.trim, cap: o.trim, capRoof: false }); }
              K.cyl(x, y, o.colR || 0.38, (o.colR || 0.38) * 0.88, c0, c1, { col: o.trim, sides: 10 });
              K.box(K.frame([x, y], [tx, ty]), -0.6, -0.6, 0.6, 0.6, c1 - 0.05, c1 + 0.45, { col: o.trim, cap: o.trim, capRoof: false });   // capital
            }
          }
        }
      }
    },
    // A wall slab L long and from y0 to y1 high along a line from `at` in direction `d` (x east, y south), `thick`
    // deep toward its left (x east, y south: (−d.y, d.x)), with arched openings: holes [[s0, s1, yb, spring], …]
    // (round heads, radius half the width).
    arcade(at, d, L, y0, y1, thick, holes, o) {
      const sh = new THREE.Shape([new THREE.Vector2(0, y0), new THREE.Vector2(L, y0), new THREE.Vector2(L, y1), new THREE.Vector2(0, y1)]);
      for (const [a, b2, yb, ys] of holes) {
        const r = (b2 - a) / 2, p = new THREE.Path();
        p.moveTo(a, yb); p.lineTo(a, ys); p.absarc(a + r, ys, r, Math.PI, 0, true); p.lineTo(b2, yb); p.lineTo(a, yb);
        sh.holes.push(p);
      }
      const g = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false, curveSegments: 8 });
      const Lw = Math.hypot(d[0], d[1]), X = new THREE.Vector3(d[0] / Lw, 0, d[1] / Lw), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3().crossVectors(X, Y);
      g.applyMatrix4(new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(P(at[0], at[1], 0)));
      g.computeVertexNormals();
      add(g, o);
    },
    roof, rest,
  };
  return K;
}

// ---- The landmarks. Each gets (K, b, bs, ks): its kit, main outline, all buildings and its own indices. Heights in
// metres above the outline's ground (`base`); "LiDAR" means read off the 2019 roof surface.
const BUILD = {
  // City Hall (1920–30): a square block of three storeys over a basement in Helidon sandstone, a pedimented portico
  // facing King George Square (tympanum 16.5 m by 3 m, Corinthian columns; Wikipedia), the auditorium's copper dome
  // in the middle (LiDAR: 31 m), and a clock tower after St Mark's Campanile (four 4.8 m clock faces; Wikipedia; LiDAR
  // stages at 73–75 m and 88 m). Column count, the tower's stage heights below 73 m and the portico's depth are a guess.
  cityhall(K, b, bs) {
    const wall = 24, F = K.frame([783.1, 660.8], [0.657, 0.754]);   // the middle of the King George Square front (it stands 3.7 m forward); v into the building
    const storey = 6.4, floors = [storey * 1.12, storey * 2.12, storey * 3.12];
    K.prism(b.rings[0], -4, wall, { col: HELIDON, style: FACADE.heritage, storey, flags: FLAG.arched | FLAG.ashlar, cap: LEAD, top: wall });
    K.dress(b.rings[0], { top: wall, floors, trim: CREAM, bay: Math.min(3.6, Math.max(2.6, storey * 0.72)), cols: [[floors[0] + 0.3, floors[2] - 0.3]], colEvery: 2, min: 10 });
    // The auditorium: a round drum and a low copper dome with a lantern.
    const [dx, dy] = F.at(-1.4, 40);
    K.lathe(dx, dy, [[17, wall - 1], [17, wall + 1.6], [17.6, wall + 1.6], [17.6, wall + 2.2], [16.6, wall + 2.2]], { col: HELIDON });
    K.lathe(dx, dy, [[16.6, wall + 2.2], [15.8, wall + 3.6], [13.6, wall + 5.2], [10, wall + 6.4], [5.5, wall + 7], [2.2, wall + 7.2]], { col: COPPER, segs: 40 });
    K.lathe(dx, dy, [[2.2, wall + 7], [2.2, wall + 8.6], [2.6, wall + 8.8], [1.2, wall + 9.6], [0.1, wall + 10.4]], { col: COPPER_DARK, segs: 12 });
    // The portico on the projecting middle of the front, under the clock tower: a stair, six columns, entablature and
    // a pediment rising just over the parapet.
    K.box(F, -11, -4.6, 11, 0.5, -3, 1.4, { col: GRANITE, cap: GRANITE, capRoof: false });
    for (let i = 0; i < 6; i++) { const [x, y] = F.at(-8.5 + i * 3.4, -2.6); K.cyl(x, y, 0.75, 0.66, 1.4, 17.2, { col: HELIDON, sides: 12 }); K.box(K.frame([x, y], [F.ux, F.uy]), -1, -1, 1, 1, 17.2, 18, { col: CREAM, cap: CREAM, capRoof: false }); }
    K.box(F, -10.4, -3.8, 10.4, 0.4, 18, 21, { col: CREAM, cap: CREAM, capRoof: false });
    K.roofOver(F, -10.6, -4, 10.6, 0.4, 21, 25, { gable: "v", col: LEAD, wall: HELIDON, roof: false });
    // The clock tower on its own outline: shaft, clock stage, an open belvedere, attic and a pyramid with a finial.
    const t = bs.find(x => x.name === "Brisbane City Hall Clock Tower"), tb = t ? t.base - b.base : 1.3;
    if (t) {
      const [cx, cy] = K.centre(t.rings[0]), T = K.frame([cx, cy], [0.652, 0.758]), h = x => tb + x;
      K.box(T, -6.6, -6.6, 6.6, 6.6, h(-4), h(52), { col: HELIDON, style: FACADE.plain, cap: null });
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K.box(T, su * 6.6 - 0.9, sv * 6.6 - 0.9, su * 6.6 + 0.9, sv * 6.6 + 0.9, h(0), h(52), { col: FREESTONE, cap: null });
      K.box(T, -7.2, -7.2, 7.2, 7.2, h(52), h(53), { col: CREAM, cap: CREAM, capRoof: false });
      K.box(T, -6.8, -6.8, 6.8, 6.8, h(53), h(61), { col: HELIDON, cap: null });
      for (const [nu, nv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, y] = T.at(nu * 6.9, nv * 6.9), nx = T.ux * nu - T.uy * nv, ny = T.uy * nu + T.ux * nv;
        K.disc(x, y, h(57), nx, ny, 2.55, { col: HANDS, depth: 0.3 });
        K.disc(x + nx * 0.12, y + ny * 0.12, h(57), nx, ny, 2.3, { col: FACE, depth: 0.2 });
        K.clock(x, y, h(57), nx, ny, { hour: { long: 1.25, wide: 0.24, out: 0.28 }, minute: { long: 1.9, wide: 0.16, out: 0.34 } });
      }
      K.box(T, -7.2, -7.2, 7.2, 7.2, h(61), h(62), { col: CREAM, cap: CREAM, capRoof: false });
      for (const su of [-1, 1]) for (const sv of [-1, 1]) K.box(T, su * 6.2 - 0.9, sv * 6.2 - 0.9, su * 6.2 + 0.9, sv * 6.2 + 0.9, h(62), h(70), { col: HELIDON, cap: null });
      for (const k of [-2, 2]) for (const [a, b2] of [[k, -6.2], [k, 6.2], [-6.2, k], [6.2, k]]) { const [x, y] = T.at(a, b2); K.cyl(x, y, 0.45, 0.4, h(62), h(70), { col: FREESTONE }); }
      K.box(T, -3.8, -3.8, 3.8, 3.8, h(62), h(70), { col: DARK, cap: null });            // the dark interior behind the arcade
      K.box(T, -7.3, -7.3, 7.3, 7.3, h(70), h(71.6), { col: CREAM, cap: CREAM, capRoof: false });
      K.box(T, -5.2, -5.2, 5.2, 5.2, h(71.6), h(75), { col: HELIDON, cap: null });
      K.roofOver(T, -5.6, -5.6, 5.6, 5.6, h(75), h(86.5), { col: COPPER, roof: false });
      K.cyl(cx, cy, 0.5, 0.05, h(86.5), h(90.5), { col: COPPER_DARK, sides: 8 });
    }
  },

  // Treasury (1886–1928): a four-storey perimeter block in sandstone ashlar (basement, piano nobile and two floors;
  // Wikipedia/QHR) round a courtyard, arcaded on the Queen, George and William Street sides, each with a central
  // tower a storey taller under a pediment; corner pavilions step forward. The Elizabeth Street side has no arcade.
  // The arcades are drawn as engaged columns between arched windows (a guess at depth: real loggias are open).
  treasury(K, b) {
    const wall = 23.5, storey = 5.3, floors = [storey * 1.12, storey * 2.12, storey * 3.12], bay = Math.min(3.6, Math.max(2.6, storey * 0.72));
    const F = K.frame([757.4, 930.6], [0.673, 0.739]);                   // u along Queen Street, v into the block
    K.prism(b.rings[0], -4, wall, { col: SANDSTONE, style: FACADE.heritage, storey, flags: FLAG.arched | FLAG.ashlar, cap: IRON, top: wall });
    const arcaded = (e, a, c) => { const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], d = [m[0] - F.o[0], m[1] - F.o[1]], u = d[0] * F.ux + d[1] * F.uy; return u < 80; };   // not the Elizabeth Street side
    K.dress(b.rings[0], { top: wall, floors, trim: CREAM, bay, cols: [[floors[0] + 0.3, floors[1] - 0.3], [floors[1] + 0.3, floors[2] - 0.3], [floors[2] + 0.3, wall - 2]], edges: arcaded, min: 12 });
    K.dress(b.rings[0], { top: wall, floors, trim: CREAM, bay, edges: (e, a, c) => !arcaded(e, a, c), min: 8 });
    // Central towers: a storey taller, with a pediment over each face.
    for (const [u0, v0, u1, v1, gable] of [[35, -0.4, 51, 9, "v"], [-1.6, 26, 8, 42, "u"], [35, 60, 51, 69.6, "v"]]) {
      K.box(F, u0, v0, u1, v1, wall - 1, wall + 4.6, { col: SANDSTONE, style: FACADE.heritage, storey, flags: FLAG.arched | FLAG.ashlar, base: 0, top: wall + 4.6, cap: IRON });
      K.roofOver(F, u0 - 0.4, v0 - 0.4, u1 + 0.4, v1 + 0.4, wall + 4.6, wall + 7.6, { gable, col: IRON, wall: CREAM });
    }
  },

  // Customs House (1886–89): two storeys in rendered brick with sandstone columns, a two-storey colonnade, pedimented
  // gables and a large copper dome over the round northern end (Wikipedia/QHR). Dome and drum from the LiDAR (drum
  // to about 26 m, top 41 m); the number of columns is a guess.
  customs(K, b) {
    const wall = 16.5, storey = 7, floors = [storey * 1.12];
    K.prism(b.rings[0], -4, wall, { col: C("#ddd0b0"), style: FACADE.heritage, storey, flags: FLAG.arched, cap: IRON, top: wall });
    K.dress(b.rings[0], { top: wall, floors, trim: CREAM, bay: Math.min(3.6, Math.max(2.6, storey * 0.72)), cols: [[1.2, wall - 2]], colR: 0.5, min: 8 });
    const x = 1514.5, y = 287;
    K.lathe(x, y, [[7.6, wall - 1], [7.6, 18], [8.1, 18], [8.1, 18.8], [7.2, 18.8], [7.2, 24.2], [7.8, 24.2], [7.8, 25], [7.2, 25]], { col: CREAM, segs: 32 });
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; K.cyl(x + Math.cos(a) * 7.45, y + Math.sin(a) * 7.45, 0.32, 0.28, 18.8, 24.2, { col: FREESTONE, sides: 8 }); }
    K.lathe(x, y, [[7.2, 25], [7, 27.5], [6.2, 30.5], [4.8, 33.2], [2.8, 35.2], [1.4, 35.8]], { col: COPPER, segs: 32 });
    K.lathe(x, y, [[1.4, 35.6], [1.4, 38.2], [1.8, 38.4], [0.8, 39.6], [0.1, 41]], { col: COPPER_DARK, segs: 10 });
    // Pedimented gable on the Queen Street end.
    const F = K.frame([1479, 302.2], [16.2, 18.4]);
    K.roofOver(F, 4, -1.2, 20.5, 1, wall - 1.3, wall + 3.2, { gable: "u", col: IRON, wall: CREAM, roof: false });
  },

  // Parliament House (1865–89, French Renaissance): an L of two wings along George and Alice Streets,
  // in pale Woogaroo sandstone, with mansard roofs clad in copper since the 1980s (Wikipedia), arcaded along
  // its street fronts. Pavilions from the LiDAR: the corner one to 26 m, the tall central one on the George Street
  // wing to 34 m, the end ones to 26 m; wing roofs to about 21 m. The copper's colour and the arcade depth are a guess.
  parliament(K, b) {
    const wall = 16, storey = (wall - 1.6) / 2.12;
    K.prism(b.rings[0], -4, wall, { col: C("#d9c8a2"), style: FACADE.heritage, storey, flags: FLAG.arched | FLAG.ashlar, cap: COPPER_DARK, top: wall });
    const A = K.frame([1111.3, 1362.3], [-0.757, 0.652]), B = K.frame([1111.3, 1362.3], [0.666, 0.747]);
    // Wing 1 along A (u 0..74, its v toward the forecourt is negative in A's frame), wing 2 along B.
    // The street fronts (George Street along wing 2, Alice Street along wing 1), between the pavilions.
    const street = (e, a, c) => { const m = [(a[0] + c[0]) / 2 - 1111.3, (a[1] + c[1]) / 2 - 1362.3], u1 = m[0] * -0.757 + m[1] * 0.652, u2 = m[0] * 0.666 + m[1] * 0.747; return (u2 < 4 && u1 > 18) || (u1 < 4 && u2 > 18); };
    K.dress(b.rings[0], { top: wall, floors: [storey * 1.12], trim: CREAM, bay: Math.min(3.6, Math.max(2.6, storey * 0.72)), cols: [[0.8, storey * 1.12 - 0.3], [storey * 1.12 + 0.3, wall - 2]], edges: street, min: 10 });
    K.dress(b.rings[0], { top: wall, floors: [storey * 1.12], trim: CREAM, bay: 3, edges: (e, a, c) => !street(e, a, c), min: 8 });
    const roof = { col: COPPER_DARK };
    K.roofOver(A, 9, -24.5, 74, -0.5, wall, 21.5, { ...roof, inset: 4 });
    K.roofOver(B, 9, 0.5, 96, 20, wall, 21.5, { ...roof, inset: 4 });
    // Pavilions: a mansard on a short raised block; the central one taller, with a second stage and a lantern.
    const pav = (F, u0, v0, u1, v1, eave, top, inset) => {
      K.box(F, u0, v0, u1, v1, wall - 1, eave, { col: C("#d9c8a2"), style: FACADE.heritage, storey, flags: FLAG.arched | FLAG.ashlar, cap: null, top: eave });
      K.box(F, u0 - 0.5, v0 - 0.5, u1 + 0.5, v1 + 0.5, eave - 0.6, eave, { col: CREAM, cap: null });
      K.roofOver(F, u0, v0, u1, v1, eave, top, { ...roof, inset });
    };
    pav(B, -1, 0, 17, 18, 18, 26, 4);
    pav(A, 58, -16, 74.5, 0.5, 17.5, 26, 4);
    pav(B, 81, 0, 97, 20, 17.5, 26, 4);
    pav(B, 38, -1, 56, 19, 19, 29.5, 3);
    const [cx, cy] = B.at(47, 9);
    K.roofOver(K.frame([cx, cy], [B.ux, B.uy]), -5, -5, 5, 5, 29.5, 33.2, { ...roof, inset: 2.5, roof: false });
    K.cyl(cx, cy, 0.9, 0.9, 33.2, 34.6, { col: COPPER, sides: 8 });
    K.cyl(cx, cy, 0.08, 0.08, 34.6, 40, { col: DARK, sides: 6 });          // flagpole
  },

  // St Stephen's Cathedral (1863–1922, Gothic Revival): a cruciform church in Brisbane tuff with freestone dressings
  // (Wikipedia), its west front between two towers with octagonal spires. From the LiDAR: spires 31 m, ridge 22 m,
  // eaves about 10 m, transept across the east end. Window shapes are round-headed (the facade shader has no pointed
  // arch), and the spires' pinnacles are left out.
  cathedral(K, b) {
    const F = K.frame([1274.5, 636], [0.667, 0.75]), eave = 10, storey = (eave - 1.6) / 1.12;
    const walls = { col: TUFF, style: FACADE.heritage, storey, flags: FLAG.arched, cap: null, top: eave };
    K.box(F, -0.5, -7.6, 36, 6.4, -4, eave, walls);
    K.roofOver(F, -0.5, -7.6, 36, 6.4, eave, 22, { gable: "u", col: SLATE, wall: TUFF });
    K.box(F, 36, -12, 50, 15, -4, eave, walls);
    K.roofOver(F, 36, -12, 50, 15, eave, 20.5, { gable: "v", col: SLATE, wall: TUFF });
    K.box(F, 50, -5, 54, 4, -4, eave - 1, walls);
    K.roofOver(F, 50, -5, 54, 4, eave - 1, 16, { inset: 3, col: SLATE });
    for (const v of [-6, 6]) {
      K.box(F, -2, v - 2.6, 3.2, v + 2.6, -4, 19.5, { col: TUFF, style: FACADE.heritage, storey: 6, flags: FLAG.arched, cap: FREESTONE, capRoof: false, top: 19.5 });
      K.box(F, -2.3, v - 2.9, 3.5, v + 2.9, 18.8, 19.6, { col: FREESTONE, cap: FREESTONE, capRoof: false });
      const [x, y] = F.at(0.6, v);
      K.cyl(x, y, 2.4, 0.05, 19.6, 31, { col: FREESTONE, sides: 8, turn: Math.PI / 8 });
      for (const [a, c] of [[-2, -2.6], [3.2, -2.6], [3.2, 2.6], [-2, 2.6]]) { const [px, py] = F.at(a, v + c); K.cyl(px, py, 0.45, 0.02, 19.6, 22.4, { col: FREESTONE, sides: 6 }); }
    }
    const [rx, ry] = F.at(-0.55, -0.6);
    K.disc(rx, ry, 13.5, -F.ux, -F.uy, 2.6, { col: FREESTONE, depth: 0.3 });
    K.disc(rx - F.ux * 0.1, ry - F.uy * 0.1, 13.5, -F.ux, -F.uy, 2.1, { col: C("#3b3348"), depth: 0.3 });
  },

  // Brisbane Square (2006, Denton Corker Marshall): a 37-storey glass tower, roof 151 m (Wikipedia), its massing from
  // OSM's parts and the LiDAR (blocks at 141–151 m), on a glazed lobby, over a podium of about 16 m holding the base's
  // coloured spaces (Council and the library; Wikipedia), drawn red and amber: their colours are a guess.
  square(K, b, bs, ks) {
    const ground = p => p.base - b.base, red = C("#b0473c"), amber = C("#d9a441");
    let podium = 0;
    for (const k of ks) {
      const p = bs[k];
      if (!p.part || (p.mh || 0) >= 90) continue;                       // the 100–147 m part repeats the tower's own top
      const g = ground(p), lo = p.mh ? g + p.mh : g - 4;
      if (p.h > 120 && p.mh) {                                          // the tower stands on a glazed lobby below its first floor
        K.prism(grow(p.rings[0], 0.94), g - 4, g + p.mh + 0.2, { col: C("#4d5a61"), style: FACADE.glass, storey: 4.5, cap: null, top: g + p.mh });
        K.prism(p.rings[0], lo, g + p.h, { col: GLASS_GREY, style: FACADE.glass, storey: 3.8, cap: C("#8d8c88"), top: g + p.h });
      } else if (p.h > 120 && !p.mh && p.rings[0].length <= 10) {       // the slender full-height slice
        K.prism(p.rings[0], lo, g + p.h, { col: C("#d5d3cc"), style: FACADE.plain, cap: C("#8d8c88"), top: g + p.h });
      } else {                                                          // the podium (LiDAR: about 16 m), in colour
        const c = podium++ % 2 ? amber : red;
        K.prism(p.rings[0], lo, 16, { col: c, style: FACADE.glass, storey: 5, cap: C("#a19f99"), top: 16 });
      }
    }
  },

  // 1 William Street (2016, Woods Bagot): 49 floors, a rounded square in plan, its crown cut on a slope (LiDAR: a
  // plane from 170 m to 226 m, fitted to 2,455 squares within 0.6 m median), an antenna to 267 m (Wikipedia; LiDAR 261).
  william(K, b, bs, ks) {
    const tk = ks.find(k => bs[k].part), t = tk != null ? bs[tk] : b, d = t.base - b.base;
    const top = (x, y) => d + Math.min(226, Math.max(168, 383.41 + 0.78726 * x - 0.69206 * y));
    K.prism(t.rings[0], -4, 226, { col: GLASS_BLUE, style: FACADE.glass, storey: 3.9, cap: C("#8f989c"), top: 226, topAt: top });
    // The crown is a screen, not a plate: here and there the LiDAR fell 10 m through it. Drawn as dark panels lying level across the slope
    // in a pale frame; how many, and their colour, are a guess.
    const r = t.rings[0], up = [0.7511, -0.6602], [cx, cy] = K.centre(r), PITCH = 4.4, GAP = 0.8, LIFT = 0.4, IN = 1.8, col = C("#566067");
    const across = q => {                           // where the level line q metres up the slope from the middle meets the outline
      const v = []; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const f = n => (r[n] - cx) * up[0] + (r[n + 1] - cy) * up[1] - q, a = f(i), b = f(j); if (a > 0 === b > 0) continue;
        const k = a / (a - b); v.push(-(r[i] + (r[j] - r[i]) * k - cx) * up[1] + (r[i + 1] + (r[j + 1] - r[i + 1]) * k - cy) * up[0]);
      }
      return v.length > 1 ? [Math.min(...v) + IN, Math.max(...v) - IN] : null;
    };
    const at = (q, w, lift) => { const x = cx + up[0] * q - up[1] * w, y = cy + up[1] * q + up[0] * w; return K.P(x, y, top(x, y) + lift); };
    for (let q = -40; q < 40; q += PITCH) {
      const a = across(q), b = across(q + PITCH - GAP), m = across(q - IN), n = across(q + PITCH - GAP + IN); if (!a || !b || !m || !n || a[1] - a[0] < 3 || b[1] - b[0] < 3) continue;
      const T = [at(q, a[0], LIFT), at(q, a[1], LIFT), at(q + PITCH - GAP, b[1], LIFT), at(q + PITCH - GAP, b[0], LIFT)], F = [at(q, a[0], 0), at(q, a[1], 0), at(q + PITCH - GAP, b[1], 0), at(q + PITCH - GAP, b[0], 0)];
      K.piece(K.faces([T, ...T.map((p, i) => [p, T[(i + 1) % 4], F[(i + 1) % 4], F[i]])], at(q + PITCH / 2, 0, -3)), { col, roof: true, top: 226 });
    }
    K.cyl(1001, 1361, 0.7, 0.25, top(1001, 1361) - 1, 261 - b.base, { col: C("#b7b9ba"), sides: 8 });
  },

  // Riparian Plaza (2005, Harry Seidler): 53 floors to a 200 m roof, car parks, offices and a reshaped residential top
  // with curving terraces toward the river, and a 50 m communications spire to 250 m (Wikipedia). The lower block and
  // upper tier are OSM and LiDAR (150.6 m and 200.7 m); the terraces are drawn as white slabs every 3.4 m (a guess).
  riparian(K, b, bs, ks) {
    K.prism(b.rings[0], -4, b.h, { col: GLASS_GREY, style: FACADE.glass, storey: 3.4, cap: C("#9c9a95"), top: b.h });
    const up = bs[ks.find(k => bs[k].of != null)];
    if (!up) return;
    K.prism(up.rings[0], b.h - 0.5, up.h, { col: C("#7e8c94"), style: FACADE.glass, storey: 3.4, cap: C("#a4a29c"), top: up.h });
    const [cx, cy] = K.centre(up.rings[0]), r = up.rings[0];
    const grown = s => r.map((v, i) => i % 2 ? cy + (v - cy) * s : cx + (v - cx) * s);
    for (let h = b.h + 3.4; h < up.h - 2; h += 3.4) K.prism(grown(1.075), h - 0.32, h, { col: WHITE, cap: WHITE, capRoof: false });
    K.prism(grown(1.03), up.h, up.h + 2.2, { col: WHITE, cap: WHITE, capRoof: false });
    K.cyl(1440, 600, 0.9, 0.25, up.h, 250, { col: C("#c9c9c6"), sides: 8 });
  },

  // Queen's Wharf (opened 2024): the seven-storey podium (OSM's height, 30 m, an estimate), Rosewood and Dorsett
  // (190 m, 43 floors), Queen's Wharf Residences (231.1 m, 63 floors) and the Star Grand's two curved towers (101 m),
  // joined at the top by the Sky Deck. Glass tints are a guess; the LiDAR (2019) saw a building site. Towers 5 and 6
  // aren't built.
  wharf(K, b, bs, ks) {
    let top = 101;
    for (const k of ks) {
      const t = bs[k];
      if (t.of != null || (t.part && !WHARF.includes(t.name))) continue;
      const d = t.base - b.base, h = d + t.h;
      const res = t.name === "Queen's Wharf Residences", star = t.name === "The Star Grand", pod = t.name === "Queen's Wharf";
      if (pod) {
        K.prism(t.rings[0], -4, t.h, { col: C("#c8b79c"), style: FACADE.glass, storey: 4.3, cap: C("#8f8d86"), top: t.h });
        // Its roof is the resort's level 7 recreation deck (Queen's Wharf Brisbane, 2022: 12,000 m²). What stands on
        // it isn't published: a glass balustrade round the edge, a pool with a paved surround toward the river and
        // trees in planters are a guess.
        K.prism(t.rings[0], t.h, t.h + 1.1, { col: C("#a9c3cc"), cap: null });
        const pool = (x, y, a, L, W) => { const c = Math.cos(a), s = Math.sin(a), p = [];
          for (const [u, v] of [[-L, -W], [L, -W], [L, W], [-L, W]]) p.push(x + u / 2 * c - v / 2 * s, y + u / 2 * s + v / 2 * c); return p; };
        K.prism(pool(948, 1262, -0.72, 34, 16), t.h, t.h + 0.12, { col: C("#d8d2c4"), cap: C("#d8d2c4"), capRoof: false });   // surround
        K.prism(pool(948, 1262, -0.72, 26, 9), t.h, t.h + 0.16, { col: C("#d8d2c4"), cap: C("#3d9fc4"), capRoof: false });     // water
        for (const [x, y] of [[925, 1250], [932, 1278], [966, 1240], [958, 1228], [940, 1222], [985, 1222], [915, 1232], [945, 1281]]) {
          K.cyl(x, y, 1.6, 1.6, t.h, t.h + 0.9, { col: C("#d9d4c8"), sides: 10 });
          K.cyl(x, y, 2.6, 1.6, t.h + 0.9, t.h + 4.5, { col: C("#58763f"), sides: 8 });
        }
        continue;
      }
      K.prism(t.rings[0], d - 4, h, { col: star ? GLASS_BRONZE : res ? C("#8c9aa2") : GLASS_BLUE, style: FACADE.glass, storey: star ? 3.6 : 3.2, cap: C("#8f8d86"), top: h });
      if (res) for (let y = d + 36; y < h - 4; y += 3.2) K.prism(grow(t.rings[0], 1.04), y - 0.3, y, { col: WHITE, cap: WHITE, capRoof: false });
      if (star) {
        top = h;
        // The facade's lighting pillars (Wikipedia: 350 of them): slim white fins up the walls from the podium's
        // roof, one every 3.6 m along the outline.
        const r = t.rings[0], [cx, cy] = K.centre(r);
        for (let i = 0; i + 3 < r.length; i += 2) {
          const ax = r[i], ay = r[i + 1], bx = r[i + 2], by = r[i + 3], L = Math.hypot(bx - ax, by - ay);
          if (L < 1) continue;
          let nx = (by - ay) / L, ny = -(bx - ax) / L;
          if (nx * ((ax + bx) / 2 - cx) + ny * ((ay + by) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
          for (let u = 1.8; u < L - 0.6; u += 3.6) {
            const x = ax + (bx - ax) * u / L, y = ay + (by - ay) * u / L, tx = (bx - ax) / L * 0.2, ty = (by - ay) / L * 0.2;
            const fin = [x - tx, y - ty, x + tx, y + ty, x + tx + nx * 0.7, y + ty + ny * 0.7, x - tx + nx * 0.7, y - ty + ny * 0.7];
            K.prism(fin, 30, h, { col: C("#eeece6"), cap: C("#eeece6"), capRoof: false });
          }
        }
      } else K.prism(grow(t.rings[0], 1.0), h, h + 3, { col: C("#d4d2cc"), cap: C("#9a9891"), capRoof: false });
    }
    // The Sky Deck (2024): a 250 m crescent on level 23, 100 m above William Street, along the tops of the Star
    // Grand's two curved towers, across the 25 m gap between them and on to the Residences tower (Queen's Wharf
    // Brisbane's construction releases, 2022–23; Wikipedia). The two towers and the Residences stand on one circle,
    // centre (909, 1265) local and about 49 m out, fitted to the towers' outlines; the deck follows it from the
    // western tower's north tip (−114°, angles with y south) round the south to the Residences (−2°): 250 m along its
    // middle at 57 m. Its depth (26 m, overhanging the towers' outer walls by about 3 m), its section (a white slab,
    // a glazed storey of bars and restaurants, an open deck with glass balustrades and planting) and colours are a
    // guess: no published plan gives them.
    const cx = 909, cy = 1265, a0 = -2 * Math.PI / 180, a1 = 246 * Math.PI / 180, aLink = 29 * Math.PI / 180;
    // Over the Star Grand the deck is 26 m deep about a middle 57 m out; the link from the south tower's east end
    // (29°) to the Residences narrows to 16 m, a bridge to the tower rather than a slab across it.
    const half = a => { const u = Math.max(0, Math.min(1, (aLink - a) / (aLink - a0))); return 13 - 5 * u * u * (3 - 2 * u); };
    const lo = a => 57 - half(a), hi = a => 57 + half(a);
    // It stops at the Residences' wall: for each radius, the angle (coming round from the Star Grand) at which
    // that circle meets the tower's outline, so the end follows the facade's curve.
    const resK = ks.find(k => bs[k].name === "Queen's Wharf Residences" && bs[k].of == null), resRing = resK != null ? bs[resK].rings[0] : null;
    const ends = new Map();                             // (asked for the same few radii over and over)
    const endAt = r => { let a = ends.get(r); if (a === undefined) ends.set(r, a = findEnd(r)); return a; };
    const findEnd = r => {
      if (!resRing) return a0;
      for (let a = aLink; a > a0 - 0.3; a -= 0.002) if (inRing(cx + Math.cos(a) * r, cy + Math.sin(a) * r, resRing)) return a + 0.004;
      return a0;
    };
    // A band of the deck between radii fl(a) and fh(a), from the Residences round to the north tip.
    const band = (fl, fh) => {
      const ae = r => endAt(r), aL = ae(fl(aLink)), aH = ae(fh(aLink)), out = [];
      const n = Math.ceil((a1 - aH) / 0.035);
      for (let i = 0; i <= n; i++) { const a = aH + (a1 - aH) * i / n, r = fh(a); out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
      const m = Math.ceil((a1 - aL) / 0.035);
      for (let i = m; i >= 0; i--) { const a = aL + (a1 - aL) * i / m, r = fl(a); out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
      for (let q = 1; q < 8; q++) {                                    // the end, along the tower's wall
        const aG = aL + (aH - aL) * q / 8, r = fl(aG) + (fh(aG) - fl(aG)) * q / 8, a = ae(r);
        out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      return out;
    };
    const h0 = top;
    K.prism(band(lo, hi), h0 - 0.6, h0 + 1.0, { col: C("#f0efea"), cap: C("#f0efea"), capRoof: false });                       // white slab, soffit
    K.prism(band(a => lo(a) + 1.2, a => hi(a) - 1.2), h0 + 1.0, h0 + 4.6, { col: C("#2f3a42"), style: FACADE.glass, storey: 3.6, cap: null, top: h0 + 4.6 });  // the glazed storey
    K.prism(band(lo, hi), h0 + 4.6, h0 + 5.4, { col: C("#f0efea"), cap: C("#b8a88c"), capRoof: false });                       // the open deck (timber-toned)
    for (const [fl, fh] of [[lo, a => lo(a) + 0.12], [a => hi(a) - 0.12, hi]])                                                // glass balustrades
      K.prism(band(fl, fh), h0 + 5.4, h0 + 6.6, { col: C("#a9c3cc"), cap: C("#e0e6e6"), capRoof: false });
    const aStop = endAt(57) + 4 / 57;
    for (let a = a1 - 0.06; a > aStop; a -= 10 / 57) {                                                                       // planters along the middle
      const x = cx + Math.cos(a) * 57, y = cy + Math.sin(a) * 57;
      K.cyl(x, y, 1.3, 1.3, h0 + 5.4, h0 + 6.2, { col: C("#d9d4c8"), sides: 10 });
      K.cyl(x, y, 1.5, 0.9, h0 + 6.2, h0 + 7.6, { col: C("#58763f"), sides: 8 });
    }
  },

  // QPAC (1985, Robin Gibson; Brutalist): low terraced halls in honey-coloured concrete under three fly towers
  // (LiDAR: about 28, 33 and 35 m; OSM's tier rings), the Lyric, Concert Hall and Playhouse. The colour is a guess.
  qpac(K, b, bs, ks) {
    K.prism(b.rings[0], -4, 16, { col: GIBSON, style: FACADE.plain, cap: C("#9c958a"), top: 16 });
    K.dress(b.rings[0], { top: 16, floors: [5.2], trim: C("#d8c7ae"), min: 15 });
    const tier = bs[ks.find(k => bs[k].of != null)];
    if (!tier) return;
    const heights = [34.5, 27.8, 33.4];                                 // LiDAR p90 above the ground, ring by ring
    tier.rings.slice(0, tier.n || 1).forEach((r, i) => K.prism(r, 14, heights[i] ?? 28, { col: GIBSON, style: FACADE.plain, cap: C("#9c958a"), top: heights[i] ?? 28 }));
  },

  // GOMA (2006, Architectus): a long low gallery under a thin flat roof that overhangs its walls, with a raised
  // skylit spine down its length (LiDAR: walls to about 23 m, spine to 27 m), glazed toward the river.
  goma(K, b) {
    K.prism(b.rings[0], -4, 20.5, { col: C("#b9c3c5"), style: FACADE.glass, storey: 6.5, cap: null, top: 20.5 });
    K.prism(grow(b.rings[0], 1.06), 20.5, 23.2, { col: WHITE, cap: C("#d7d6d0") });
    const F = K.frame([146, 840], [-54, 45]);
    K.box(F, 0, -6, 70, 6, 23.2, 26.8, { col: C("#8fa4ab"), style: FACADE.glass, storey: 3.6, cap: C("#d7d6d0"), capRoof: false, top: 26.8 });
  },

  // The Mansions (1889, G. H. M. Addison; QHR 600119): a row of six terrace houses at George and Margaret Streets,
  // three storeys with the top one partly in the roof, face brick "relieved with Oomaroo stone" (Addison, 1890: Oamaru
  // limestone from New Zealand), unified by arcades on the ground and first floors along both street fronts, entries
  // in alternating pairs under triangular pediments, a decorative parapet with two sculpted limestone cats on the
  // George Street side, octagonal bays carried up as hipped roofs at right angles to the main roof, and a painted
  // corrugated steel roof (Wikipedia). Five houses face George Street (the outline's 43 m front), the larger corner
  // house Margaret Street (its 22 m front); the rear wings are the outline's. A guess: the loggia's depth (2.2 m), the
  // arch sizes and spacing, the storey heights, the pediments' and bay roofs' places, the cats' places, the chimneys,
  // and every colour (red brick, white limestone, a dark red roof).
  mansions(K, b) {
    const BRICK = C("#7f4332"), STONE = C("#e3dccb"), ROOFC = C("#5e3a33");
    const o = [1047.9, 1262.5], F = K.frame(o, [27, 33.6]);          // u along George Street from the Margaret corner, v into the block
    const LG = 43.1, LM = 22.1, deep = 2.2, eaves = 7.6, g1 = 3.95;
    // The body behind the loggias: the outline with both street fronts set back.
    const uv = [[deep, LM], [deep, deep], [LG, deep], [43, 12.1], [41.1, 12.1], [41, 22.6], [30.3, 22.5], [30.2, 15.7], [26.5, 15.7], [26.5, 22.9], [16.3, 23], [16.2, 15.9], [12, 15.9], [12, 23.6], [2.9, 23.7], [2.9, 22.1]];
    K.prism(uv.flatMap(([u, v]) => F.at(u, v)), -4, eaves, { col: BRICK, style: FACADE.heritage, storey: 3.75, flags: FLAG.arched | 8, cap: ROOFC, top: eaves });
    // The arcades: on each street front, a brick wall with round-headed openings on two floors, a balustrade under the
    // first-floor ones, limestone bands at the floor and under the parapet.
    const fronts = [[F.at(0, 0), [F.ux, F.uy], LG, 15], [F.at(0, LM), [F.uy, -F.ux], LM, 8]];
    for (const [at, d, L, n] of fronts) {
      const bay = L / n, w = bay - 0.62, holes = [];
      for (let i = 0; i < n; i++) { const a = i * bay + (bay - w) / 2; holes.push([a, a + w, -0.29, 2.15], [a, a + w, g1 + 1.0, g1 + 1.75]); }
      K.arcade(at, d, L, -0.3, eaves, 0.42, holes, { col: BRICK, top: eaves });
      const fr = K.frame(at, d);
      for (const [h0, h1] of [[g1 - 0.2, g1 + 0.05], [g1 + 0.9, g1 + 1.02], [eaves - 0.25, eaves]]) K.box(fr, -0.05, -0.12, L + 0.05, 0.5, h0, h1, { col: STONE, cap: STONE, capRoof: false });
      // Keystones over every arch.
      for (let i = 0; i < n; i++) for (const ys of [2.15 + w / 2, g1 + 1.75 + w / 2]) { const u = (i + 0.5) * bay; K.box(fr, u - 0.18, -0.06, u + 0.18, 0.44, ys - 0.05, ys + 0.4, { col: STONE, cap: STONE, capRoof: false }); }
      // The parapet with its coping.
      K.box(fr, 0, 0, L, 0.4, eaves, eaves + 1.0, { col: BRICK, cap: STONE, capRoof: false });
      K.box(fr, -0.06, -0.06, L + 0.06, 0.46, eaves + 1.0, eaves + 1.18, { col: STONE, cap: STONE, capRoof: false });
    }
    // The loggias' first floor, and the end wall closing the George Street loggia.
    K.box(F, 0, 0.3, LG, deep, g1 - 0.2, g1, { col: STONE, cap: STONE, capRoof: false });
    K.box(F, 0.3, 0, deep, LM, g1 - 0.2, g1, { col: STONE, cap: STONE, capRoof: false });
    K.box(F, LG - 0.45, 0, LG, deep, -0.3, eaves, { col: BRICK, cap: BRICK, capRoof: false });
    // Pediments over the entries, in pairs, and one over the corner house's door on Margaret Street.
    for (const uc of [8.6, 17.2, 25.9, 34.5]) K.roofOver(F, uc - 1.9, -0.1, uc + 1.9, 0.5, eaves + 1.18, eaves + 2.6, { gable: "v", col: STONE, wall: STONE, roof: false });
    K.roofOver(F, -0.1, 9.2, 0.5, 13.0, eaves + 1.18, eaves + 2.6, { gable: "u", col: STONE, wall: STONE, roof: false });
    // The roof: a steep hip over the front range, the corner house's own along Margaret Street, and the bays' hipped
    // roofs at right angles to it, one per house.
    K.roofOver(F, deep, deep, LG, 12.1, eaves, 13.7, { col: ROOFC, inset: 4.95 });
    K.roofOver(F, deep, deep, 12, LM, eaves, 13.2, { col: ROOFC, inset: 4.9 });
    for (const uc of [16.6, 25.2, 33.8, 39.4]) {
      K.box(F, uc - 1.6, deep, uc + 1.6, 6, eaves, eaves + 1.6, { col: BRICK, style: FACADE.heritage, storey: 3.75, flags: FLAG.arched | 8, cap: null, top: eaves + 1.6 });
      K.roofOver(F, uc - 1.8, deep - 0.2, uc + 1.8, 6.4, eaves + 1.6, eaves + 3.8, { col: ROOFC, inset: 1.8 });
    }
    // Chimneys on the party walls.
    for (const u of [12.4, 21, 29.6, 38.2]) { K.box(F, u - 0.45, 9.6, u + 0.45, 10.6, eaves, 14.6, { col: BRICK, cap: null }); K.box(F, u - 0.55, 9.5, u + 0.55, 10.7, 14.6, 14.9, { col: STONE, cap: STONE, capRoof: false }); }
    // The two limestone cats on the George Street parapet, facing the street.
    for (const uc of [12.9, 30.2]) {
      K.box(F, uc - 0.32, 0.05, uc + 0.32, 0.38, eaves + 1.18, eaves + 1.5, { col: STONE, cap: STONE, capRoof: false });
      K.box(F, uc - 0.14, 0.02, uc + 0.14, 0.26, eaves + 1.45, eaves + 1.72, { col: STONE, cap: STONE, capRoof: false });
      for (const s2 of [-1, 1]) K.cyl(...F.at(uc + s2 * 0.08, 0.1), 0.05, 0.001, eaves + 1.72, eaves + 1.84, { col: STONE, sides: 4 });
    }
  },
};

// An outline scaled about its centre (overhangs, terrace slabs).
function grow(r, s) {
  let x = 0, y = 0; const m = r.length / 2;
  for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; }
  x /= m; y /= m;
  return r.map((v, i) => i % 2 ? y + (v - y) * s : x + (v - x) * s);
}

export const buildLandmarks = (...a) => whole(landmarkPieces(...a));
export function* landmarkPieces(scene) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh = null; }
  if (S.scene !== "cbd" || !data || !found.length) return;
  const geoms = [], spans = [];
  let offset = 0;
  forgetClocks();
  for (const L of found) { yield;
    const b = data.buildings[L.main];
    let K;
    try { if (L.hand) K = buildHand(L, b, W, data.meta); else { K = kit(b.base * W.vex); BUILD[L.key](K, b, data.buildings, L.ks); } }
    catch (e) { console.warn("landmark", L.key, e); continue; }
    const roofN = K.roof.reduce((n, g) => n + g.attributes.position.count, 0);
    spans.push({ L, start: offset, count: roofN });
    for (const g of [...K.roof, ...K.rest]) { geoms.push(g); offset += g.attributes.position.count; }
  }
  yield; geoms.push(...buildShrine(), ...buildSign()); yield;
  if (!geoms.length) return;
  const merged = mergeGeometries(geoms); yield;
  for (const g of geoms) g.dispose();
  // The city's own facade shaders (a vec4 `street` and empty `shopn`, as the city's roofs carry), so the big facade
  // shader is compiled once, not a second time for the landmarks' attribute layout.
  let mat = null;
  if (facadeMats.map) shopAttrs(merged, null); else mat = facadeMaterial();
  mesh = new THREE.Mesh(merged, mat || facadeMats.map);
  if (!mat) useFacade(mesh);
  mesh.name = "landmarks";
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.renderOrder = WALLS_AT;                     // with the city's walls (engine.js)
  scene.add(mesh);
  yield; if (!mat) buildFine(scene, g => { shopAttrs(g, null); const m = new THREE.Mesh(g, facadeMats.map); useFacade(m); return m; });
  yield; if (!mat) buildHands(scene, (g, col, ground) => { const K = kit(ground); K.piece(g, { col, top: 100 }); const p = K.rest[0]; shopAttrs(p, null); return p; }, mergeGeometries, useFacade);
  releaseLater(merged, ["color"]);   // phones: freed once uploaded but for the colours (render/release.js)
  // Each landmark's roof run, for every outline of it the flood model counts as a building (city.js paints it).
  const attr = merged.attributes.color;
  for (const { L, start, count } of spans) {
    if (!count) continue;
    const a = attr.array, col = new THREE.Color(a[start * 3], a[start * 3 + 1], a[start * 3 + 2]);
    for (const k of L.ks) if (!data.buildings[k].part || data.buildings[k].of == null) addRoof(k, { start, count, col, attr }, L.hand);
  }
}
