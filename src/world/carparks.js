// Car park entrances: a frame with its sign and the signed height on a striped bar, and the car park behind it, seen through the opening. They stand in
// the walls OpenStreetMap puts them on (doors.json `carparks`, `signs`; tools/cbd/doors.mjs) and at the foot of the ramps in open ground (roadsides.json
// `ramps`; tools/cbd/ramps.mjs; edges.js draws the ramps). One can't go in: what shows is interior mapping on one flat panel (the view's line traced
// through a low hall: columns, parked cars along both sides and across the end, lines on the floor, tubes along the ceiling), as the rooms behind the city's windows are (city.js). Where
// water has stood at the entrance the lights are out, and water that is there now stands inside as well. The places, the heights and which way the cars go are
// the map's; the frame, the sign and the hall are drawn for the look.
import * as THREE from "three/webgpu";
import { Fn, If, abs, attribute, cameraPosition, clamp, cos, exp, float, floor, fract, fwidth, hash, int, ivec2, length, max, min, mix, normalWorldGeometry, positionWorld, smoothstep, step, texture, textureLoad, uv, vec3, vec4 } from "three/tsl";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { standAt, kerbAt } from "./kerb.js";
import { W } from "./layout.js";
import { surfaceOver } from "../water/field.js";
import { canvas2d } from "../render/canvas2d.js";
import { uNight } from "../render/sky.js";

const BLUE = 0x1b4c8c, STEEL = 0x585e62, CONCRETE = 0xaaa79f, OPEN = 2.5, WET = 0.15;       // the sign; the frame in a wall and at a ramp; how high an opening in a wall is; water at the door that puts the lights out (power.js's)
const ROWS = ["CAR PARK", "CAR PARK EXIT", "PRIVATE CAR PARK", "NO ENTRY", "LOW CLEARANCE"];
let atlas = null, heights = [], state = null;
export const carparkLamps = [];                 // for the night light map, as doors.js's

// What stands at each entrance, in a door's own frame (doors.js: x out of the wall, y up, z along it).
// `box`: doors.js's. → { list: [{ x, z, m, geos }] for its merged meshes, quads: [{ x, z, m, g }] for \`openings\`' material }
export function carparkPieces(D, ramps, ox, oz, box, frame) {
  carparkLamps.length = 0; const list = [], quads = [], E = [];
  for (let i = 0, k = 0; i < (D?.carparks.length || 0); i += 5, k += 3) {
    const [x0, y0, nx, nz, w] = D.carparks.slice(i, i + 5), [h, way, own] = D.signs ? D.signs.slice(k, k + 3) : [0, 0, 0], x = x0 - ox, z = y0 - oz;
    E.push({ x, z, nx, nz, w, h, way, own, y: Math.min(standAt(x + nx * 0.5, z + nz * 0.5), standAt(x + nx * 2, z + nz * 2)), open: OPEN, out: 0.13, frame: STEEL });
  }
  for (const r of ramps || []) E.push({ x: r.x - ox, z: r.y - oz, nx: -r.d[0], nz: -r.d[1], w: 2 * r.e, h: r.h, way: ["both", "in", "out"].indexOf(r.way), own: r.own, y: r.foot * W.vex, open: r.clear, out: 0.09, frame: CONCRETE, ramp: r });
  heights = [...new Set(E.map(e => e.h).filter(Boolean))].sort(); atlas?.dispose(); atlas = signAtlas(heights);
  state?.dispose(); state = new THREE.DataTexture(new Float32Array(64 * 4), 64, 1, THREE.RGBAFormat, THREE.FloatType); state.needsUpdate = true;
  E.slice(0, 64).forEach((e, id) => {
    const { x, z, nx, nz, w, open, out } = e, m = frame(x, z, nx, nz, e.y), geos = [], put = (g, kind, M = m) => quads.push({ x, z, m: M, g: dress(g, id, kind, w / 2, open) });
    const plate = (row, hgt, X, Y, Z = 0, M = m, turn = 0) => put(cell(new THREE.PlaneGeometry(hgt * 4, hgt), row).rotateY(Math.PI / 2 + turn).translate(X, Y, Z), 0, M);
    // The frame: two posts, a beam, the sign's board on it.
    const proud = e.ramp ? 0.3 : 0.32, post = e.ramp ? 0.22 : 0.2, side = e.ramp ? w / 2 - post / 2 : w / 2 + post / 2, span = e.ramp ? w : w + 2 * post, sign = Math.min(0.46, span / 5.2), top = open + 0.14;
    for (const s of [-1, 1]) geos.push(box(proud, open + 0.6, post, e.frame, proud / 2, -0.6, s * side));
    geos.push(box(proud, 0.14, span, e.frame, proud / 2, open, 0), box(proud - 0.06, sign + 0.1, span, BLUE, (proud - 0.06) / 2, top, 0));
    plate(e.own ? 2 : e.way === 2 ? 1 : 0, sign, proud - 0.045, top + sign / 2 + 0.05);
    put(new THREE.PlaneGeometry(w, open).rotateY(Math.PI / 2).translate(out, open / 2, 0), e.own ? 2 : 1);
    // The signed height on a striped bar, hung across it: under the beam in a wall, a step before the front on a ramp.
    const X = e.ramp ? 0.75 : proud - 0.05, Y = Math.min(open - 0.16, (e.h || 2.05)), L = (e.ramp ? w : w - 0.1) - 0.1, n = Math.round(L / 0.42);
    for (let k = 0; k < n; k++) geos.push(box(0.07, 0.14, L / n, k % 2 ? 0x1b1b1b : 0xe2b322, X, Y, ((k + 0.5) / n - 0.5) * L));
    for (const s of [-1, 1]) geos.push(e.ramp ? box(0.8, 0.05, 0.05, STEEL, X / 2, open - 0.02, s * L * 0.36) : box(0.02, 0.02, 0.02, STEEL, X, Y + 0.14, s * L * 0.36), box(0.02, Math.max(0.03, open - Y - 0.14), 0.02, STEEL, X, Y + 0.14, s * L * 0.36));
    plate(e.h ? ROWS.length + heights.indexOf(e.h) : 4, 0.26, X + 0.045, Y + 0.07);
    if (e.way === 2 && !e.ramp) plate(3, 0.2, proud + 0.005, 1.7, side);
    list.push({ x, z, m, geos });
    // A blue P: on a blade out of the wall beside an entrance, on a post at the top of a ramp (one that only comes out says so instead).
    if (e.ramp) {
      const r = e.ramp, s = -r.len - 1.2, spot = [1, -1].map(k => { const v = k * (r.e + 0.75), px = x - nx * s - nz * v, pz = z - nz * s + nx * v; return [px, pz, kerbAt(px, pz) ?? 9]; }).sort((a, b) => (b[2] > 0.5) - (a[2] > 0.5) || a[2] - b[2])[0];
      if (!r.own && spot[2] > 0.5) { const [px, pz] = spot, P = frame(px, pz, nx, nz, standAt(px, pz)); list.push({ x: px, z: pz, m: P, geos: [box(0.07, 2.8, 0.07, STEEL, 0, 0, 0), e.way === 2 ? box(0.09, 0.3, 1.14, 0xb3202a, 0, 2.36, 0) : box(0.09, 0.62, 0.62, BLUE, 0, 2.2, 0)] });
        for (const t of [0, Math.PI]) put((e.way === 2 ? cell(new THREE.PlaneGeometry(1.08, 0.27), 3) : cell(new THREE.PlaneGeometry(0.58, 0.58), -1)).rotateY(Math.PI / 2).translate(0.05, 2.51, 0).rotateY(t), 0, P); }
    } else if (!e.own && e.way !== 2) {
      geos.push(box(0.7, 0.62, 0.05, BLUE, 0.42, 3.35, side), box(0.1, 0.05, 0.05, STEEL, 0.05, 3.6, side));
      for (const t of [0, Math.PI]) put(cell(new THREE.PlaneGeometry(0.58, 0.58), -1).rotateY(t).translate(0.42, 3.66, side + (t ? -0.03 : 0.03)), 0);
    }
    carparkLamps.push([x + nx * 1.1, e.y + open - 0.15, z + nz * 1.1, e.y, 0.4]);
    e.cells = [1.5, 4].map(d => cellOf(x + nx * d, z + nz * d)).filter(c => c >= 0);
  });
  openings.E = E.slice(0, 64); updateCarparks();
  return { list, quads };
}
const cellOf = (x, z) => { const i = Math.floor(x / S.DX + S.NX / 2), j = Math.floor(z / S.DX + S.NY / 2); return i >= 0 && j >= 0 && i < S.NX && j < S.NY ? j * S.NX + i : -1; };
function dress(g, id, kind, half, open) {
  if (g.index) g = g.toNonIndexed(); const p = g.attributes.position, a = new Float32Array(p.count * 4), b = new Float32Array(p.count * 2);
  for (let k = 0; k < p.count; k++) { a.set([p.getZ(k), p.getY(k), half, open], 4 * k); b.set([kind, id], 2 * k); }
  g.setAttribute("op", new THREE.BufferAttribute(a, 4)); g.setAttribute("who", new THREE.BufferAttribute(b, 2)); return g;
}
// A row of the atlas on a plane (−1: the P alone).
function cell(g, row) { const t = g.attributes.uv, [x, y, w, h] = row < 0 ? [0.5, 7, 0.125, 1] : [(row >> 3) * 0.5, row & 7, 0.5, 1]; for (let k = 0; k < t.count; k++) t.setXY(k, x + t.getX(k) * w, 1 - (y + h - t.getY(k) * h) / 8); return g; }
function signAtlas(hs) {
  const cv = canvas2d(1024, 1024), g = cv.getContext("2d"), F = `"Arial Narrow", "Roboto Condensed", Arial, sans-serif`; g.fillStyle = "#1b4c8c"; g.fillRect(0, 0, 1024, 1024); g.textBaseline = "middle"; g.textAlign = "center";
  const say = (s, x, y, w, px, ink) => { g.fillStyle = ink; g.font = `bold ${px}px ${F}`; const k = Math.min(1, w / g.measureText(s).width); g.save(); g.translate(x, y); g.scale(k, 1); g.fillText(s, 0, 4); g.restore(); };
  const rows = [...ROWS, ...hs.map(h => `MAX ${h.toFixed(1)} m`)];
  rows.forEach((s, k) => { const x = (k >> 3) * 512, y = (k & 7) * 128;
    if (k < 3) { const P = k === 0; if (P) { g.fillStyle = "#fff"; g.fillRect(x + 14, y + 18, 92, 92); say("P", x + 60, y + 64, 90, 92, "#1b4c8c"); } say(s, x + (P ? 306 : 256), y + 64, P ? 370 : 480, 92, "#fff"); }
    else if (k === 3) { g.fillStyle = "#b3202a"; g.fillRect(x, y, 512, 128); say(s, x + 256, y + 64, 440, 96, "#fff"); }
    else { g.fillStyle = "#f4f1e6"; g.fillRect(x, y, 512, 128); g.strokeStyle = "#1b1b1b"; g.lineWidth = 8; g.strokeRect(x + 6, y + 6, 500, 116); say(s, x + 256, y + 64, 460, 92, "#1b1b1b"); } });
  g.strokeStyle = "#fff"; g.lineWidth = 6; g.strokeRect(516, 900, 120, 120); say("P", 576, 960, 100, 116, "#fff");
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
}

// The signs and what shows in the openings, one material. `op`: metres along and up from the opening's foot, its half width and its height; `who`: 0 a sign,
// 1 an opening, 2 one with its grille down; and which entrance (the lights and the water there, `state`).
export function openings() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.1 }); m.polygonOffset = true; m.polygonOffsetFactor = -1;
  const op = attribute("op", "vec4"), who = attribute("who", "vec2"), ink = texture(atlas, uv()), now = textureLoad(state, ivec2(int(who.y.add(0.5)), int(0)));
  const isSign = step(who.x, 0.5), isShut = step(1.5, who.x), fine = fwidth(op.y);
  const bar = mix(smoothstep(0.012, 0.03, abs(fract(op.y.div(0.09)).sub(0.5)).mul(0.09)).oneMinus(), float(0.45), clamp(fine.div(0.05), 0, 1)).mul(isShut);
  const band = (lo, hi, x, a) => smoothstep(lo.sub(a), lo.add(a), x).mul(smoothstep(hi.sub(a), hi.add(a), x).oneMinus()), f = float;
  const hall = Fn(() => {
    const ray = positionWorld.sub(cameraPosition).toVar(), far = length(ray).toVar(), V = ray.div(far).toVar(), pix = max(length(fwidth(V)), 1e-4).toVar(), n = normalWorldGeometry.toVar(), out = vec3(0).toVar(), lit = now.x.toVar(), wet = now.y.toVar(), sign = isSign.toVar();
    const x = op.x.toVar(), y = op.y.toVar(), half = op.z.toVar(), top = op.w.add(0.35).toVar(), id = who.y.toVar();
    If(sign.lessThan(0.5), () => {
      const dx = V.x.mul(n.z.negate()).add(V.z.mul(n.x)).toVar(), dy = V.y.toVar(), dz = max(V.x.mul(n.x).add(V.z.mul(n.z)).negate(), 0.02).toVar();
      const A = max(half, 2.9).add(0.2).toVar(), DEEP = f(25), sx = step(0, dx).mul(2).sub(1).toVar(), ax = max(abs(dx), 1e-3).toVar(), ex = x.mul(sx).toVar();
      const ground = min(wet, top.sub(0.1)).toVar();
      const ty = mix(y.sub(ground).max(0).div(max(dy.negate(), 1e-3)), top.sub(y).div(max(dy, 1e-3)), step(0, dy)).toVar(), tx = A.add(5).sub(ex).div(ax), tz = DEEP.div(dz).toVar();
      const t = min(min(tx, ty), tz).toVar(), ta = A.sub(ex).div(ax).toVar();
      // The rows of cars either side, as one sees them from the lane: their fronts, a column at every third bay.
      const cz = dz.mul(ta).toVar(), cy = y.add(dy.mul(ta)).toVar(), bay = floor(cz.sub(1.4).div(2.6)).toVar(), u = cz.sub(1.4).sub(bay.mul(2.6)).toVar(), seed = hash(bay.add(id.mul(37)).add(sx.mul(11)).add(500)).toVar(), a = far.add(ta).mul(pix).clamp(0.004, 0.3).toVar();
      // (and across the end, where neither side's row is met first)
      const te = DEEP.sub(5).div(dz).toVar(), ending = step(te, min(ta, t)).toVar();
      cz.assign(mix(cz, DEEP.sub(5), ending)); cy.assign(mix(cy, y.add(dy.mul(te)), ending)); const ux = x.add(dx.mul(te)).add(1.3 + 26); bay.assign(mix(bay, floor(ux.div(2.6)).add(40), ending)); u.assign(mix(u, fract(ux.div(2.6)).mul(2.6), ending)); seed.assign(mix(seed, hash(bay.add(id.mul(37)).add(500)), ending)); a.assign(mix(a, far.add(te).mul(pix).clamp(0.004, 0.3), ending));
      const seen = mix(step(ta, t).mul(step(1.4, cz)), f(1), ending).mul(step(ground, cy)), post = seen.mul(band(f(0), f(0.34), u, a)).mul(step(fract(bay.div(3).add(0.01)), 0.1)).toVar();
      const body = band(f(0.5), f(2.3), u, a).mul(band(f(0.2), f(0.86), cy, a)), glass = band(f(0.72), f(2.08), u, a).mul(band(f(0.86), f(1.38), cy, a)), car = seen.mul(max(body, glass)).mul(step(0.3, seed)).mul(post.oneMinus()).toVar();
      const lamps = band(f(0.58), f(0.74), cy, a).mul(max(band(f(0.58), f(0.9), u, a), band(f(1.9), f(2.22), u, a)));
      const paint = mix(vec3(0.5, 0.51, 0.52), vec3(0.09, 0.1, 0.12), step(0.55, fract(seed.mul(7.3)))).mul(mix(vec3(1), vec3(0.95, 0.25, 0.2), step(0.86, fract(seed.mul(13.7)))));
      const coat = mix(mix(paint, vec3(0.05, 0.06, 0.07), glass), vec3(0.75), lamps), pillar = mix(vec3(0.5, 0.49, 0.46), mix(vec3(0.75, 0.55, 0.08), vec3(0.06), step(0.5, fract(cy.add(u).mul(3)))), band(f(0.1), f(1.1), cy, a));
      // The hall itself.
      const hx = ex.add(ax.mul(t)).toVar(), hy = y.add(dy.mul(t)).toVar(), hz = dz.mul(t).toVar(), b = far.add(t).mul(pix).clamp(0.004, 0.4).toVar(), flat = step(ty, min(tx, tz)).toVar(), up = step(0, dy).toVar();
      const beam = band(f(0), f(0.5), fract(hz.div(5.2)).mul(5.2), b), line = band(f(0), f(0.11), fract(hz.sub(1.4).div(2.6)).mul(2.6), b).mul(step(A, hx));
      const floorCol = mix(mix(vec3(0.34, 0.335, 0.32), vec3(0.7), line), vec3(0.17, 0.13, 0.08), step(0.03, ground)), roof = mix(vec3(0.4, 0.395, 0.38), vec3(0.27, 0.265, 0.255), beam), wall = mix(vec3(0.44, 0.435, 0.42), vec3(0.1, 0.22, 0.45), band(f(0.9), f(1.15), hy, b));
      const shell = mix(wall, mix(floorCol, roof, up), flat), put = max(car, post), col = mix(mix(shell, coat, car), pillar, post), z = mix(hz, cz, put).toVar(), h = mix(hy, cy, put);
      const tube = flat.mul(up).mul(band(f(1.6), f(3.4), fract(hz.div(5.2)).mul(5.2), b)).mul(max(band(f(-0.1), f(0.1), hx, b), band(f(-0.1), f(0.1), hx.sub(A.add(1.2)), b))).mul(exp(hz.div(-26)));
      const pool = cos(z.div(5.2).sub(0.5).mul(6.2832)).mul(0.15).add(0.85).mul(exp(z.div(-17))).mul(mix(f(1), f(0.72), smoothstep(0.2, 1.8, h)));
      const day = uNight.oneMinus();
      out.assign(col.mul(pool.mul(lit).mul(mix(f(0.5), f(0.62), uNight)).add(exp(z.div(-2.4)).mul(day).mul(0.16)).add(day.mul(0.012).add(0.004))).add(vec3(1, 0.97, 0.88).mul(tube).mul(lit).mul(1.3)));
      out.assign(mix(out, vec3(0.05, 0.038, 0.022).mul(day.mul(0.8).add(0.2)), step(y, wet)));
    });
    return out;
  })();
  m.colorNode = vec4(mix(vec3(0.36, 0.37, 0.38).mul(bar), ink.rgb, isSign), 1);
  m.emissiveNode = mix(hall.mul(bar.oneMinus()), ink.rgb.mul(uNight).mul(now.x).mul(0.55), isSign);
  return m;
}

// After each water update: the lights, and how high water stands at each entrance over its foot.
export function updateCarparks() {
  const E = openings.E; if (!E?.length || !state || S.scene !== "cbd") return;
  const pk = !sim.dry && sim.recording ? sim.recordedPeak() : null, use = pk && pk.length === S.h.length ? pk : S.h, d = state.image.data; let changed = false;
  E.forEach((e, k) => {
    const on = !sim.dry && e.cells.some(c => use[c] > WET) ? 0 : 1, over = sim.dry ? 0 : Math.max(0, surfaceOver(e.x + e.nx * 1.5, e.z + e.nz * 1.5, e.y));
    if (d[4 * k] !== on || Math.abs(d[4 * k + 1] - over) > 0.01) { d[4 * k] = on; d[4 * k + 1] = over; changed = true; }
  });
  if (changed) state.needsUpdate = true;
}
export const carparksState = () => openings.E?.map((e, k) => ({ x: +e.x.toFixed(0), z: +e.z.toFixed(0), on: state.image.data[4 * k], wet: +state.image.data[4 * k + 1].toFixed(2), ramp: !!e.ramp }));
