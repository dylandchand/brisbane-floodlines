// What stands out from the shopfronts near the viewer: piers and frames round the glass, the low wall under it, a fascia
// with the shop's name standing off the wall, signs hung out over the footpath, menu cases, posters and cards on the glass.
// The wall itself stays painted (city.js: the glass, the room behind it, the recessed doors), laid out by the same sums
// (shopfronts.js: doorSpan, signSpan), so these parts stand exactly over the painted ones and sink into them with distance.
//
// Every part is a box: one instanced mesh, one shader, one draw (and one in each shadow map that reaches it). A front's
// boxes are worked out once, when the viewer first comes near, and the boxes of the fronts within REACH are copied into the
// buffer as the viewer moves. Not in the water's mirror or the glass's probe, not on phones, not from the map.
//
// What is real: the shop's name, and the piece of wall it has, where the shop list gives them. Everything else is made up by
// the shop's kind and a chance of its own: no front was photographed or measured, no menu, poster or card says anything
// about the real shop, and the colours are not any brand's.
import * as THREE from "three/webgpu";
import { attribute, positionGeometry, normalGeometry, positionWorld, cameraPosition, cameraViewMatrix, varying, vec2, vec3, vec4, float, floor, mod, fract, step, mix, abs, max, min, clamp, dot, smoothstep, fwidth, dFdx, dFdy, texture, Fn, If, Discard, sin, cos } from "three/tsl";
import { quality, params, MIRROR_SKIP } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { sendFirst } from "../render/upload.js";
import { onFar } from "./farview.js";
import { gustAt, uWindBend, uWindDir, uWindFlut, uWindTime } from "./wind.js";
import { nightLightAt, lampRGB } from "./nightlight.js";
import { powerOff } from "./power.js";
import { surfaceAt } from "../water/field.js";
import { floodLinePaint, paintColour, mudColour, NIGHT_GLOW } from "./highwater.js";
import { W } from "./layout.js";
import { PIER, DOORS, TRANSOM, doorSpan, signSpan, frontHash } from "./shopfronts.js";

// Colours shared with the painted fronts (city.js). Fascias mostly dark or neutral: a street of saturated panels read as toys.
const C = s => new THREE.Color(s);
export const SIGNS = ["#1f1e1d", "#1f1e1d", "#2a2927", "#2a2420", "#e8e3d6", "#e8e3d6", "#24324a", "#5e1e22", "#22392b"].map(C);
export const FRAMES = ["#282624", "#282624", "#33312f", "#8f9497", "#c9c7c0", "#5a4a34", "#4a3323", "#1f3029"].map(C);
export const RISERS = ["#2b2e30", "#3a3d3e", "#77746c", "#b8b2a5", "#20312c", "#4a2d24", "#5b6468"].map(C);
const INK = C("#efeae0"), INK_DARK = C("#1c1f22"), ACCENTS = ["#e2a417", "#c4262e", "#3a8fd0"].map(C);
const STEEL = C("#8b8f92"), DARK = C("#1a1c1e"), WARM = C("#ffe2b4"), WHITE = C("#e9e6de");
const pick = (list, h) => list[Math.min(list.length - 1, Math.floor(h * list.length))];

const REACH = 80, TRIM = 48, MOVE = 4, MAX = 9000, F = 20;   // m: how far fronts and their small parts show, how far to move before choosing again; boxes held; floats a box
// What a box's outer faces carry (`mode`).
const PLAIN = 0, NAME = 1, PRINT = 2, VINYL = 3;
let mesh = null, buf = null, fronts = [], last = null, names = null, printed = null;

export function buildShopDetail(scene, runs, atlas) {
  if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh = null; }
  fronts = []; last = null;
  if (!runs || quality === "low" || params.has("noshopdetail")) return;
  for (const list of runs.values()) for (const r of list) for (const c of r.cells) if (c.floor != null && !c.behind) {
    const w = c.face, u = (w.c0 + w.c1) / 2;
    fronts.push({ c, x: -w.nz * u + w.nx * w.c, z: w.nx * u + w.nz * w.c, y: c.floor, boxes: null });
  }
  if (!fronts.length) return;
  names = atlas;
  const box = new THREE.BoxGeometry(1, 1, 1), g = new THREE.InstancedBufferGeometry();
  g.index = box.index; for (const k of ["position", "normal", "uv"]) g.setAttribute(k, box.attributes[k]);
  buf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * F), F);
  ["sdA", "sdB", "sdC", "sdD", "sdE"].forEach((k, i) => g.setAttribute(k, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
  g.instanceCount = 1;                                   // (never none: the warm-up needs something to draw)
  mesh = new THREE.Mesh(g, material());
  mesh.name = "shop detail"; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
  mesh.layers.set(MIRROR_SKIP);
  mesh.visible = false;
  scene.add(mesh);
}

// ---- One front's boxes ----
// Written in the front's own frame: u along the wall (as the shader measures it, from the front's first u), y up from its
// floor, z out from the wall. A row: (x, y, z, yaw) (sx, sy, sz, mode) (r, g, b, glow) (what it carries) (ink r, g, b, far).
//   carries: NAME, VINYL: name index, face width and height in name cells; PRINT: the cell in the printed atlas, and 1 if it
//            is only there while the shop is open. far: how the box goes with distance: 0 sinks into the wall from TRIM, 1 from
//            REACH, 2 shrinks away (signs hung out from the wall), and over 2 by
//            how far above its middle it hangs from (m): it swings there in the wind.
function furnish({ c }) {
  const out = [], fw = c.c1 - c.c0, { nx, nz, c0, c: plane } = c.face, yaw = Math.atan2(nx, nz), h0 = c.h0, { head, lo, hi } = signSpan(h0);
  const [dl, dr] = doorSpan(c.type, c.q, fw), sill = DOORS.sill[c.type], paneW = DOORS.pane[c.type], hasT = head >= TRANSOM + 0.4;
  const h = n => frontHash(c, n, n * 3.7);              // this front's own chances
  const sign = c.quiet && frontHash(c, 8.9, 12.3) <= 0.6 ? pick(FRAMES, frontHash(c, 4.3, 2.9)) : pick(SIGNS, frontHash(c, 7.3)), pale = sign.r * 0.3 + sign.g * 0.59 + sign.b * 0.11 >= 0.4, sh2 = frontHash(c, 3.1, 17.7);
  const ink = sh2 >= 0.72 ? pick(ACCENTS, (sh2 * 7) % 1) : pale ? INK_DARK : INK;
  const frame = pick(FRAMES, frontHash(c, 4.3, 2.9)), riser = pick(RISERS, frontHash(c, 9.7, 5.1)), name = c.value % 1024 - 1, nmW = Math.max(0.05, (c.w || 60) / 60);
  const at = (u, z) => [-nz * (c0 + u) + nx * (plane + z), nx * (c0 + u) + nz * (plane + z)];
  // A box from (u0, y0, z0) to (u1, y1, z1).
  const add = (u0, u1, y0, y1, z0, z1, col, o = {}) => {
    if (u1 - u0 < 0.004 || y1 - y0 < 0.004) return;
    const [x, z] = at((u0 + u1) / 2, (z0 + z1) / 2), t = !!o.turn, k = o.ink || INK, carry = o.carry || [0, 0, 0, 0];
    out.push(x, c.floor + (y0 + y1) / 2, z, t ? yaw + Math.PI / 2 : yaw, t ? z1 - z0 : u1 - u0, y1 - y0, t ? u1 - u0 : z1 - z0, o.mode || PLAIN,
      col.r, col.g, col.b, o.glow || 0, carry[0], carry[1], carry[2], carry[3], k.r, k.g, k.b, (o.far || 0) + (o.hang ? o.hang - (y0 + y1) / 2 : 0));
  };
  // The name on a face w × h m: the lettering as large as fits (no larger than \`most\` of its natural size).
  const lettering = (w, tall, fill = 0.9, most = 1) => { const s = Math.min(w * 0.88 / (nmW * 7.8), tall * fill / 0.8, most); return [name, w / (7.8 * s), tall / (0.8 * s), 0]; };
  const deepFoot = -0.6;                                 // below the pavement, on a slope

  // Piers at the ends, on a plinth; the low wall under the glass with its ledge; the head over it all.
  for (const [a, b] of [[0, PIER], [fw - PIER, fw]]) {
    add(a, b, deepFoot, lo, 0, 0.1, frame, { far: 1 });
    add(a, b, deepFoot, 0.16, 0.1, 0.125, riser);
  }
  add(PIER, fw - PIER, head - 0.05, lo + 0.01, 0, 0.085, frame, { far: 1 });
  for (const [a, b] of [[PIER, dl], [dr, fw - PIER]]) {
    const w = b - a; if (w < 0.3) continue;
    add(a, b, deepFoot, sill - 0.035, 0, 0.075, riser, { far: 1 });
    add(a, b, sill - 0.035, sill + 0.03, 0, 0.115, frame);
    if (sill > 0.3) add(a, b, deepFoot, 0.09, 0.075, 0.09, DARK);
    const n = Math.max(1, Math.floor(w / paneW + 0.5));
    for (let i = 1; i < n; i++) add(a + w * i / n - 0.03, a + w * i / n + 0.03, sill, head, 0, 0.07, frame);
    if (hasT) add(a, b, TRANSOM - 0.03, TRANSOM + 0.03, 0, 0.06, frame);
  }
  // The entrance: jambs either side and a metal threshold.
  for (const u of [dl, dr]) add(u - 0.05, u + 0.05, deepFoot, head, 0, 0.1, frame, { far: 1 });
  add(dl + 0.05, dr - 0.05, deepFoot, 0.012, 0, 0.14, STEEL);

  // The fascia: a box standing off the wall with a thin rim and a shadow line under it.
  const deep = 0.12 + 0.1 * h(1.3), f0 = 0.06, f1 = fw - 0.06, tall = hi - lo;
  add(f0, f1, lo + 0.02, hi, 0, deep, sign, name >= 0 ? { mode: NAME, ink, carry: lettering(f1 - f0, tall - 0.02, 0.91), glow: 0.1, far: 1 } : { far: 1 });
  add(f0 - 0.02, f1 + 0.02, hi - 0.01, hi + 0.045, 0, deep + 0.04, h(2.1) < 0.5 ? frame : sign, { far: 1 });
  // Some are lit from outside: small shades on arms over the sign (cafés and dining most).
  const eats = c.kind === 3 || c.kind === 4;
  if (!c.quiet && c.lid > c.floor + hi + 0.6 && h(5.3) < (eats ? 0.55 : 0.2)) {
    const n = Math.max(2, Math.round(fw / 2.2));
    for (let i = 0; i < n; i++) {
      const u = fw * (i + 0.5) / n;
      add(u - 0.012, u + 0.012, hi + 0.3, hi + 0.325, 0, 0.5, DARK);
      add(u - 0.09, u + 0.09, hi + 0.2, hi + 0.31, 0.42, 0.58, DARK);
      add(u - 0.07, u + 0.07, hi + 0.185, hi + 0.2, 0.44, 0.56, WARM, { glow: 5 });
    }
  }

  // Hung out over the footpath: under an awning, a board across it on two rods; else a small one on a bracket.
  if (name >= 0 && h(6.7) < (c.name ? 0.72 : 0.3)) {
    const right = h(8.9) < 0.5, u = right ? fw - 0.35 : 0.35, under = c.lid < 1e3 ? c.lid - c.floor + 0.33 : 0;   // the soffit's level (shopfronts.js lids)
    if (under > 2.72 && c.deep >= 1.5) {
      const tallB = Math.min(0.42, under - 2.32 - 0.08), w = Math.min(1.7, c.deep - 0.5), z0 = Math.max(0.3, (c.deep - w) / 2), y1 = under - Math.min(0.35, under - 2.3 - tallB);
      add(u - 0.05, u + 0.05, y1 - tallB, y1, z0, z0 + w, sign, { turn: 1, mode: NAME, ink, carry: lettering(w, tallB), glow: 0.35, far: 2, hang: under + 0.02 });
      for (const z of [z0 + 0.15, z0 + w - 0.15]) add(u - 0.008, u + 0.008, y1, under + 0.02, z - 0.008, z + 0.008, STEEL, { far: 2, hang: under + 0.02 });
    } else if (!under && lo > 2.75) {
      const w = 0.78, tallB = 0.5, y1 = Math.max(lo - 0.08, 2.4 + tallB);
      add(u - 0.035, u + 0.035, y1 - tallB, y1, 0.22, 0.22 + w, sign, { turn: 1, mode: NAME, ink, carry: lettering(w, tallB), glow: 0.35, far: 2, hang: y1 + 0.045 });
      add(u - 0.015, u + 0.015, y1 + 0.03, y1 + 0.06, 0, 0.3 + w, DARK, { far: 2 });
      for (const z of [0.34, 0.1 + w]) add(u - 0.006, u + 0.006, y1 - 0.01, y1 + 0.03, z, z + 0.012, DARK, { far: 2, hang: y1 + 0.045 });
    }
  }

  // On and beside the glass. The two stretches of it, the wider first.
  const segs = [[PIER, dl], [dr, fw - PIER]].filter(([a, b]) => b - a > 0.9).sort((p, q) => q[1] - q[0] - p[1] + p[0]);
  const byDoor = ([a, b], w, gap = 0.16) => (b === dl ? [b - gap - w, b - gap] : [a + gap, a + gap + w]);   // against the entrance
  let taken = null;                                      // the stretch whose pane by the door already carries something
  if (segs.length && !c.quiet) {
    const g = segs[segs.length - 1];
    if (eats && h(11.3) < 0.85) {                        // a menu in a lit case beside the door
      const [a, b] = byDoor(g, 0.44), y = 1.12; taken = g;
      add(a - 0.03, b + 0.03, y - 0.03, y + 0.65, 0.01, 0.055, frame);
      add(a, b, y, y + 0.62, 0.05, 0.062, WHITE, { mode: PRINT, carry: [c.kind === 3 ? 1 : 0, 0, 0, 0], glow: 0.35 });
    } else if (c.lit && h(12.7) < 0.7) {                 // an OPEN card (only in shops that are lit after dark)
      const [a, b] = byDoor(g, 0.36), y = 1.5; taken = g;
      add(a, b, y, y + 0.18, 0.005, 0.02, WHITE, { mode: PRINT, carry: [4 + (h(13.1) < 0.5 ? 0 : 1), 1, 0, 0], glow: 0.12 });
    }
    const [a, b] = segs[0], n = Math.max(1, Math.floor((b - a) / paneW + 0.5)), pw = (b - a) / n;
    // The shop's own name again, small, in white vinyl on a pane (not over the clothes on show).
    const full = taken === segs[0] ? (b === dl ? n - 1 : 0) : -1;   // that pane, counted from a
    if (c.name && c.kind !== 1 && h(14.9) < 0.6 && (n > 1 || full < 0)) {
      let i = Math.floor(h(15.7) * n); if (i === full) i = (i + 1) % n;
      const w = Math.min(pw - 0.24, 1.5), y = sill > 0.5 ? 1.32 : 1.18, m = a + pw * (i + 0.5);
      if (w > 0.6) { const L = lettering(w, 0.26, 0.95, 0.4); add(m - w / 2, m + w / 2, y, y + 0.26, 0.002, 0.006, WHITE, { mode: VINYL, ink: WHITE, carry: L }); }
    } else if (!eats && h(16.1) < (c.kind === 1 ? 0.3 : 0.7)) {                 // a poster or two inside the glass
      const k = c.kind === 5 ? 3 : 2 + Math.floor(h(17.3) * 2);
      for (let i = 0; i < Math.min(n, 3); i++) {
        if (i === full || frontHash(c, 18.7, i * 9.1) < 0.45) continue;
        const m = a + pw * (i + 0.5), w = Math.min(0.62, pw - 0.3);
        if (w > 0.4) add(m - w / 2, m + w / 2, 0.95, 0.95 + w * 1.42, 0.003, 0.014, [C("#7a3d35"), C("#3e5a78"), C("#58704f"), C("#a8853f")][Math.floor(h(19.9 + i) * 4)], { mode: PRINT, carry: [k, 0, 0, 0], glow: 0.05 });
      }
    }
  }
  return new Float32Array(out);
}

// ---- What is near ----
function choose(p) {
  const near = [];
  for (const q of fronts) { const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2; if (d < (REACH + MOVE) ** 2) near.push([d, q]); }
  near.sort((a, b) => a[0] - b[0]);
  const A = buf.array; let n = 0;
  for (const [, q] of near) {
    q.boxes ||= furnish(q);
    const k = q.boxes.length / F; if (n + k > MAX) break;
    A.set(q.boxes, n * F); n += k;
  }
  mesh.geometry.instanceCount = Math.max(1, n);
  sendFirst(buf, Math.max(1, n));
  shown = { fronts: near.length, boxes: n };
}
let shown = { fronts: 0, boxes: 0 };
onFar((p, all) => {
  if (!mesh || all) return;
  // From the street, and a little way up out of it: from the map the painted fronts are all there is to see.
  if (last && Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) < MOVE) return;
  (last ||= new THREE.Vector3()).copy(p);
  let nearest = Infinity;
  for (const q of fronts) nearest = Math.min(nearest, (q.x - p.x) ** 2 + (q.y - p.y) ** 2 + (q.z - p.z) ** 2);
  mesh.visible = nearest < REACH * REACH;
  if (mesh.visible) choose(p);
});
// The fronts themselves, for what stands before them (sandbags.js): [{ c (shopfronts.js's cell), x, y, z }].
export const shopFronts = () => fronts;
export const furnishForTest = import.meta.env?.DEV ? furnish : null;
export const shopDetailState = () => ({ ...shown, visible: !!mesh?.visible });
if (import.meta.env?.DEV) window.__shopdetail = { state: shopDetailState, get mesh() { return mesh; }, get fronts() { return fronts; } };

// ---- The shader ----
function material() {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.1 });
  const A = attribute("sdA", "vec4"), B = attribute("sdB", "vec4"), K = attribute("sdC", "vec4"), D = attribute("sdD", "vec4"), E = attribute("sdE", "vec4");
  const s = A.w.sin(), k = A.w.cos(), turn = v => vec3(v.x.mul(k).add(v.z.mul(s)), v.y, v.z.mul(k).sub(v.x.mul(s)));
  // With distance a part sinks through the wall it stands on (or shrinks away, hung-out signs), before it could shimmer.
  const dist = cameraPosition.sub(A.xyz).length(), small = step(E.w, 0.5), hung = step(1.5, E.w);
  const gone = mix(smoothstep(REACH - 12, REACH - 2, dist), smoothstep(TRIM - 12, TRIM, dist), small).toVar();
  // (An OPEN card goes when floodwater has put the building's power out.)
  const shut = step(1.5, B.w).mul(step(B.w, 2.5)).mul(step(0.5, D.y)).mul(powerOff(A.xyz, turn(vec3(0, 0, 1))));
  const local = positionGeometry.mul(B.xyz).mul(max(hung.mul(gone), shut).oneMinus());
  const sink = B.z.add(0.18).mul(gone).mul(hung.oneMinus());
  // A hung sign swings along the wall from where it hangs, its rods with it: a lean with the wind and its own slow beat, more in a gust (the
  // beats are fixed and only the size follows the wind; wind.js makes both small under reduced motion).
  const swing = max(E.w.sub(2), 0).toVar(), along = mix(turn(vec3(1, 0, 0)), turn(vec3(0, 0, 1)), step(0.5, B.w)), drop = swing.sub(local.y).mul(step(0.001, swing));
  const phase = A.x.mul(1.7).add(A.z.mul(2.3)), gust = gustAt(A.x, A.z);
  const lean = dot(uWindDir, along.xz).mul(uWindBend).mul(2.6).add(sin(uWindTime.mul(4.3).add(phase)).mul(0.7).add(sin(uWindTime.mul(2.7).add(phase.mul(1.9))).mul(0.45)).mul(uWindFlut).mul(0.9)).mul(gust);
  m.positionNode = A.xyz.add(turn(local.sub(vec3(0, 0, sink)))).add(along.mul(drop.mul(sin(lean)))).add(vec3(0, drop.mul(cos(lean).oneMinus()), 0));
  const n = varying(turn(normalGeometry), "vSdN");
  m.normalNode = cameraViewMatrix.mul(vec4(n.normalize(), 0)).xyz.normalize();

  const col = varying(K, "vSdCol"), ink = varying(E.xyz, "vSdInk"), carry = varying(D, "vSdCarry"), mode = floor(varying(B.w, "vSdMode").add(0.5));
  const f = varying(positionGeometry, "vSdF"), face = step(0.499, abs(f.z));   // the two broad faces
  const front = step(0.5, abs(varying(normalGeometry.z, "vSdNz"))).mul(face);
  // On the wall's own cells, whichever way the box is turned: a hung-out sign asks its own wall.
  const wallN = varying(mix(turn(vec3(0, 0, 1)), turn(vec3(-1, 0, 0)), hung), "vSdW");
  const powered = powerOff(varying(A.xyz, "vSdAt"), wallN).oneMinus().toVar();

  // Names from the sign atlas (shopfronts.js nameAtlas: three to a cell, coverage in a channel each). The atlas holds 65
  // pixels to a metre of sign, a third of what the eye gets at 3 m, so close up its soft edges are drawn sharp again: the
  // coverage is cut at one half over a screen pixel's width, and left as it is from where the atlas is the finer of the two.
  const x = mix(f.x, f.x.negate(), step(f.z, 0)).toVar();   // left to right on either face
  const cx = x.mul(carry.y).add(0.5), cy = f.y.mul(carry.z).add(0.5);
  const { tex, cols, rows } = names, size = vec2(tex.image.width, tex.image.height);
  const dx = vec2(dFdx(cx), dFdx(cy)).div(vec2(cols, rows)).toVar(), dy = vec2(dFdy(cx), dFdy(cy)).div(vec2(cols, rows)).toVar();
  const texels = max(dx.mul(size).length(), dy.mul(size).length()).toVar();   // atlas pixels to a screen pixel
  const read = off => {
    const idx = floor(carry.x.add(0.5)), layer = mod(idx, 3), cell = floor(idx.div(3).add(0.01)), c = mod(cell, cols), r = floor(cell.div(cols).add(0.001));
    const qx = cx.add(off.x), qy = cy.add(off.y), uv = vec2(c.add(clamp(qx, 0.002, 0.998)).div(cols), float(1).sub(r.add(1).sub(clamp(qy, 0.02, 0.98)).div(rows)));
    const t = texture(tex, uv).grad(dx, dy), v = dot(t.rgb, vec3(step(layer, 0.5), step(0.5, layer).mul(step(layer, 1.5)), step(1.5, layer)));
    const w = clamp(texels.mul(0.6), 0.08, 0.5), sharp = smoothstep(float(0.5).sub(w), float(0.5).add(w), v);
    return mix(sharp, v, smoothstep(0.7, 1.4, texels)).mul(step(0, qx)).mul(step(qx, 1)).mul(step(0, qy)).mul(step(qy, 1));
  };
  // → vec4(colour, how much it glows of itself after dark)
  const surf = Fn(() => {
    const out = vec4(col.xyz, 0).toVar(), md = mode.toVar(), fr = front.toVar();
    If(md.equal(NAME).and(fr.greaterThan(0.5)), () => {
      // Letters standing off the panel: a soft shadow down and to one side by day.
      const t = read(vec2(0)), sd = read(vec2(-0.0016, 0.03)).mul(uNight.oneMinus()).mul(0.45).mul(smoothstep(0.4, 1.2, texels).oneMinus());
      const edge = min(float(0.5).sub(abs(f.x)).mul(fwidth(f.x).reciprocal()), float(1));
      out.assign(vec4(mix(col.xyz.mul(sd.oneMinus()), ink, t).mul(mix(float(0.7), float(1), edge)), t));
    }).ElseIf(md.equal(PRINT).and(fr.greaterThan(0.5)), () => {
      const id = floor(carry.x.add(0.5)), wide = step(3.5, id);        // cells 0–3 across the top, the small cards under them
      const lo = mix(vec2(id.mul(0.25), 0.25), vec2(id.sub(4).mul(0.25), 0.125), wide), sz = mix(vec2(0.25, 0.75), vec2(0.25, 0.125), wide);
      const t = texture(print(), lo.add(vec2(x.add(0.5), f.y.add(0.5)).mul(sz)));
      out.assign(vec4(mix(t.rgb, col.xyz, t.a.oneMinus().mul(2).min(1)), 1));
    }).ElseIf(md.equal(VINYL), () => {
      const t = read(vec2(0)).mul(fr);
      Discard(t.lessThan(0.5));
      out.assign(vec4(ink, 0));
    });
    return out;
  })().toVar();

  // The past floods' painted lines run on across these parts, and water leaves them wet, as on the wall behind.
  const p = positionWorld, cur = surfaceAt(p).toVar(), side = step(abs(n.y), 0.5);
  const over = p.y.sub(cur.mul(W.vex)), wet = smoothstep(0.02, 0.4, over).oneMinus().mul(step(-0.6, over)).mul(side);
  const lines = floodLinePaint({ p: p.sub(vec3(n.x, 0, n.z).mul(0.1)), n: wallN, top: p.y.add(50), cur, side: side.mul(step(0.7, dot(n, wallN))) }).toVar();
  const base = mix(mix(mix(surf.xyz, mudColour(), lines.z), surf.xyz.mul(0.35), lines.y), paintColour(), lines.x).toVar();
  m.colorNode = base.mul(wet.mul(0.45).oneMinus());
  m.maskShadowNode = mode.notEqual(float(VINYL));                      // letters stuck on the glass: too thin to throw a shadow, and their box isn't to throw one for them
  const nl = nightLightAt(p.xz.add(wallN.xz.mul(0.8)));
  const spill = base.mul(lampRGB(1, 0.76, 0.5).mul(nl.lamp).add(vec3(1, 0.86, 0.68).mul(nl.shop).mul(0.6))).mul(0.4).mul(side.mul(0.6).add(0.4)).min(0.3);   // (no more than that: a pale sign beside a lamp lost its letters in the glare)
  // Signs glow a little and their letters more, while the building has power; a lamp's glow (over 1) is its own light.
  const letter = surf.w.mul(mode.equal(NAME).select(float(1), float(0)));   // (each at its own strength: a soft edge between the two would glow over a pale sign)
  const shine = mix(base.mul(col.w).mul(letter.oneMinus()).add(ink.mul(letter).mul(0.7)), base.mul(col.w), step(letter, 0));
  m.emissiveNode = shine.mul(powered).add(spill).mul(uNight).mul(lines.x.oneMinus()).add(paintColour().mul(lines.x).mul(NIGHT_GLOW).mul(uNight));
  m.roughnessNode = mix(float(0.5), float(0.8), lines.x);
  return m;
}

// ---- Printed things ----
// Made up, and saying nothing of the shop: menus as rules of grey where the words would be, posters as plain shapes over a
// colour of their own (alpha: where the box's colour shows), and OPEN cards. 1024 × 1024: four tall cells, then small ones.
function print() {
  if (printed) return printed;
  const S = 1024, cv = document.createElement("canvas"); cv.width = cv.height = S;
  const g = cv.getContext("2d"), font = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
  g.fillStyle = "#e9e6de"; g.fillRect(0, 0, S, S);
  const cell = (i, f) => { g.save(); g.beginPath(); g.rect(i * 256, 0, 256, 768); g.clip(); g.translate(i * 256, 0); g.scale(1, 768 / 361); f(); g.restore(); };   // drawn at 256 × 361, a page's shape
  const rules = (x, y, w, n, step, ink) => { for (let i = 0; i < n; i++) { const r = ((i * 73 + n * 31 + x) % 17) / 17; g.fillStyle = ink; g.fillRect(x, y + i * step, w * (0.5 + 0.3 * r), 4); g.fillRect(x + w * 0.9, y + i * step, w * 0.1, 4); } };
  const title = (t, y, px, ink) => { g.fillStyle = ink; g.font = `bold ${px}px ${font}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(t, 128, y); };
  cell(0, () => { g.fillStyle = "#f1ece0"; g.fillRect(0, 0, 256, 361); title("MENU", 34, 36, "#2a2420"); g.fillStyle = "#2a2420"; g.fillRect(40, 58, 176, 2); rules(28, 80, 200, 6, 15, "#6b645a"); rules(28, 186, 200, 5, 15, "#6b645a"); rules(28, 278, 200, 4, 15, "#6b645a"); });
  cell(1, () => { g.fillStyle = "#20241f"; g.fillRect(0, 0, 256, 361); title("MENU", 34, 36, "#efeae0"); rules(28, 74, 200, 8, 15, "#b9b5a6"); rules(28, 214, 200, 7, 15, "#b9b5a6"); });
  const clear = (x, y, w, h) => { g.clearRect(x, y, w, h); g.fillStyle = "rgba(128,128,128,0.5)"; g.fillRect(x, y, w, h); };
  cell(2, () => { clear(0, 0, 256, 361); g.fillStyle = "#ece7db"; g.beginPath(); g.ellipse(128, 150, 74, 74, 0, 0, 7); g.fill(); g.fillStyle = "#2a2c2e"; g.fillRect(60, 268, 136, 7); g.fillRect(84, 286, 88, 4); g.fillRect(84, 298, 88, 4); });
  cell(3, () => { clear(0, 0, 256, 361); g.fillStyle = "#ece7db"; g.fillRect(0, 238, 256, 123); g.fillRect(28, 60, 90, 9); g.fillRect(28, 84, 150, 9); g.fillStyle = "#4a4d50"; rules(28, 262, 200, 5, 16, "#777a7c"); });
  for (const [i, bg, fg] of [[0, "#1b1d1f", "#f3efe4"], [1, "#f3efe4", "#8c1d1d"]]) {
    g.fillStyle = bg; g.fillRect(i * 256, 768, 256, 128); g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(i * 256 + 10, 778, 236, 108);
    g.fillStyle = fg; g.font = `bold 72px ${font}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("OPEN", i * 256 + 128, 836);
  }
  printed = new THREE.CanvasTexture(cv);
  printed.colorSpace = THREE.SRGBColorSpace; printed.anisotropy = 8; printed.generateMipmaps = true; printed.minFilter = THREE.LinearMipmapLinearFilter;
  return printed;
}
