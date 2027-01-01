// What stands at the CBD's kerbs besides the footpath furniture (footpath.json, from tools/cbd/streetlife.mjs):
// traffic signals where OSM maps them (posts at the stop lines, secondaries across the junction, mast arms over
// wide approaches, pedestrian lanterns with push buttons at signal crossings), street name blades at junctions,
// Council's parking signs, road signs from OSM's tags (speed limits, one way, no entry) and OSM's bollards. Instanced. The signals cycle (illustratively: a fixed two-phase
// cycle per junction, offset junction to junction, in real seconds whatever the flood's speed) and glow brighter
// after dark; traffic.js stops cars at their red lights through `signalGreen`. Scenery: the model never sees it.
import * as THREE from "three/webgpu";
import { uv, vec2, vec3, float, step, mix, max, abs, clamp, fwidth, instancedBufferAttribute, texture, normalLocal } from "three/tsl";
import { S } from "../sim/solver.js";
import { quality } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { standAt } from "./kerb.js";
import { city } from "./city.js";
import { deckOver } from "./bridges.js";
import { muddy } from "./highwater.js";
import { whole } from "./pace.js";

let group = null, lamps = null, heads = [], lastT = -1;
const SHOW = 700;                        // m: hidden when the map camera is farther than this from its target

// ---- the signal cycle (seconds): phase 0 green, amber, all red; phase 1 the same. 100 s in all, as most CBD
// junctions ran on a weekday afternoon (Council's SCATS open data); amber 4 s, all red 2 s. ----
const GREEN = 44, AMBER = 4, ALLRED = 2, HALF = GREEN + AMBER + ALLRED, CYCLE = 2 * HALF;
const offsetOf = g => ((g * 2654435761) >>> 0) / 4294967296 * CYCLE;
// 0 green, 1 amber, 2 red, for a head of phase `ph` in group `g` at time t.
export function signalState(g, ph, t) {
  const c = ((t + offsetOf(g)) % CYCLE + CYCLE) % CYCLE - ph * HALF, u = (c + CYCLE) % CYCLE;
  return u < GREEN ? 0 : u < GREEN + AMBER ? 1 : 2;
}
// Junctions whose signals the flood has put out (lampfail.js), by group: dark lenses; drivers and people then go when it is clear.
export const deadSignals = new Set();
export const signalGreen = (g, ph, t) => signalState(g, ph, t) === 0;
// Pedestrians: walk for the first 60% of the other phase's green, then a flashing red man to its amber's end.
// people.js waits for the walking man with it.
export function walkState(g, ph, t) {
  const c = ((t + offsetOf(g)) % CYCLE + CYCLE) % CYCLE - (1 - ph) * HALF, u = (c + CYCLE) % CYCLE;
  return u < GREEN * 0.6 ? 0 : u < GREEN + AMBER ? 1 : 2;   // 0 walk, 1 flashing don't walk, 2 don't walk
}

// Lamp colours: lit (linear, over 1 so they bloom) and dark lenses.
const LIT = [new THREE.Color(0.25, 2.6, 1.6), new THREE.Color(3.0, 1.35, 0.05), new THREE.Color(3.0, 0.12, 0.06)];
const DARK = [new THREE.Color(0.02, 0.06, 0.05), new THREE.Color(0.08, 0.05, 0.01), new THREE.Color(0.08, 0.015, 0.01)];
const PED_LIT = [new THREE.Color(0.25, 2.6, 1.4), new THREE.Color(3.0, 0.15, 0.08)];    // green walking man, red standing man
const DEAD = new THREE.Color();
const PED_DARK = [new THREE.Color(0.02, 0.05, 0.04), new THREE.Color(0.07, 0.015, 0.01)];

// ---- lettering atlases ----
// Plate inks by colour code (red restrictive, green time-limited parking, blue accessible), sRGB.
const INK = ["#c3161c", "#007a4d", "#1d55a6"];
const FONT = '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
// Write `text` centred at (x, y) in a bold face `size` px high, squeezed sideways to fit `maxW`.
function fitText(ctx, text, x, y, size, maxW) {
  ctx.font = `bold ${size}px ${FONT}`;
  const w = ctx.measureText(text).width, k = Math.min(1, maxW / Math.max(w, 1));
  ctx.save(); ctx.translate(x, y); ctx.scale(k, 1); ctx.fillText(text, 0, 0); ctx.restore();
}
function canvasTexture(cv) {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
// A blade's length (m): 100 mm letters, 0.5–1.15 m.
const bladeLength = name => Math.max(0.5, Math.min(1.15, 0.16 + name.length * 0.072));
// Street names, white on Council blue with a white rule round the edge, one cell each. cell(index, aspect) gives
// [u offset, u scale, v offset, v scale] for a blade `aspect` times longer than it is deep.
function bladeAtlas(names, scale) {
  const CH = Math.round(48 * scale), CW = Math.round(288 * scale), cols = Math.floor(2048 * scale / CW), rows = Math.ceil(names.length / cols);
  const cv = document.createElement("canvas"); cv.width = cols * CW; cv.height = rows * CH;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#1d4f9c"; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  names.forEach((name, i) => {
    const x0 = (i % cols) * CW, y0 = Math.floor(i / cols) * CH, len = bladeLength(name) / 0.2 * CH;
    ctx.strokeStyle = "#f2f3ef"; ctx.lineWidth = Math.max(1, CH * 0.035);
    ctx.strokeRect(x0 + CH * 0.07, y0 + CH * 0.07, len - CH * 0.14, CH * 0.86);
    ctx.fillStyle = "#f2f3ef";
    fitText(ctx, name.toUpperCase(), x0 + len / 2, y0 + CH * 0.53, Math.round(CH * 0.56), len - CH * 0.4);
  });
  const tex = canvasTexture(cv), W = cv.width, H = cv.height;
  return { tex, cell: (i, aspect) => [(i % cols) * CW / W, aspect * CH / W, 1 - (Math.floor(i / cols) + 1) * CH / H, CH / H] };
}
// Parking plates, one cell per design (see tools/cbd/streetlife.mjs): a border in the plate's colour, a symbol or
// big letters, lines of small text, a grey line for hours the data doesn't give; the foot is left for the arrow.
function plateAtlas(designs, scale) {
  const CW = Math.round(128 * scale), CH = 2 * CW, cols = Math.floor(2048 * scale / CW), rows = Math.ceil(designs.length / cols);
  const cv = document.createElement("canvas"); cv.width = cols * CW; cv.height = rows * CH;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#f4f4ef"; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  designs.forEach(([c, sym, big, lines, hours], i) => {
    const x0 = (i % cols) * CW, y0 = Math.floor(i / cols) * CH, ink = INK[c], cx = x0 + CW / 2, u = CW / 128;
    ctx.strokeStyle = ink; ctx.lineWidth = 4 * u; ctx.strokeRect(x0 + 5 * u, y0 + 5 * u, CW - 10 * u, CH - 10 * u);
    ctx.fillStyle = ink; ctx.strokeStyle = ink;
    let y = y0 + 16 * u;                                      // next free row
    if (sym === 1 || sym === 2) {
      const r = 34 * u, cy = y + r;
      ctx.lineWidth = 9 * u; ctx.beginPath(); ctx.arc(cx, cy, r - 4.5 * u, 0, Math.PI * 2); ctx.stroke();
      if (sym === 2) fitText(ctx, "P", cx, cy + 3 * u, Math.round(50 * u), 60 * u);
      ctx.beginPath(); ctx.moveTo(cx - r * 0.66, cy - r * 0.66); ctx.lineTo(cx + r * 0.66, cy + r * 0.66); ctx.stroke();
      y = cy + r + 10 * u;
    } else if (sym === 3) {
      // A white wheelchair figure on a blue square, under a P.
      fitText(ctx, "P", cx, y + 30 * u, Math.round(64 * u), 100 * u);
      const s = 70 * u, sx = cx - s / 2, sy = y + 66 * u;
      ctx.fillRect(sx, sy, s, s);
      ctx.fillStyle = "#f4f4ef"; ctx.strokeStyle = "#f4f4ef"; ctx.lineWidth = 6 * u; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(sx + s * 0.42, sy + s * 0.18, s * 0.08, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(sx + s * 0.42, sy + s * 0.3); ctx.lineTo(sx + s * 0.42, sy + s * 0.55); ctx.lineTo(sx + s * 0.65, sy + s * 0.55); ctx.lineTo(sx + s * 0.75, sy + s * 0.78); ctx.stroke();
      ctx.beginPath(); ctx.arc(sx + s * 0.42, sy + s * 0.64, s * 0.2, Math.PI * 0.55, Math.PI * 1.75); ctx.stroke();
      ctx.lineCap = "butt"; ctx.fillStyle = ink;
      y = sy + s + 10 * u;
    } else if (big) {
      fitText(ctx, big, cx, y + 36 * u, Math.round(78 * u), CW - 24 * u);
      y += 78 * u;
    }
    // Small text fills what is left above the foot (the arrow band), larger when there is little of it.
    const foot = y0 + CH - 52 * u, n = lines.length + (hours ? 1 : 0);
    if (n) {
      const room = foot - y, lh = Math.min(sym || big ? 24 * u : 40 * u, room / n);
      let ly = y + (room - lh * n) / 2 + lh / 2;
      for (const l of lines) { fitText(ctx, l, cx, ly, Math.round(lh * 0.8), CW - 22 * u); ly += lh; }
      if (hours) { ctx.globalAlpha = 0.55; ctx.fillRect(cx - 38 * u, ly - lh * 0.22, 76 * u, lh * 0.18); ctx.fillRect(cx - 30 * u, ly + lh * 0.1, 60 * u, lh * 0.18); ctx.globalAlpha = 1; }
    }
  });
  const tex = canvasTexture(cv), W = cv.width, H = cv.height;
  return { tex, du: CW / W, dv: CH / H, cell: i => [(i % cols) * CW / W, 1 - (Math.floor(i / cols) + 1) * CH / H] };
}

// Road signs (footpath.json rsigns: kind 1 speed limit, 2 one way, 3 no entry), each design once in an atlas at its
// own proportions: plate size in metres and how to draw it. cell(key) gives [u offset, u scale, v offset, v scale].
const ROAD = { 1: [0.45, 0.6], 2: [0.75, 0.25], 3: [0.5, 0.65] };
const roadKey = (kind, v) => kind === 1 ? `s${v}` : kind === 2 ? `o${v}` : "n";
function roadAtlas(keys, scale) {
  const C = Math.round(256 * scale), cols = Math.max(1, Math.min(keys.length, Math.floor(2048 * scale / C))), rows = Math.ceil(keys.length / cols);
  const cv = document.createElement("canvas"); cv.width = cols * C; cv.height = rows * C;
  const ctx = cv.getContext("2d"), W = cv.width, H = cv.height, at = new Map();
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  keys.forEach((key, i) => {
    const kind = key[0] === "s" ? 1 : key[0] === "o" ? 2 : 3, [pw, ph] = ROAD[kind], k = C * 0.96 / Math.max(pw, ph);
    const w = pw * k, h = ph * k, x0 = (i % cols) * C + (C - w) / 2, y0 = Math.floor(i / cols) * C + (C - h) / 2, cx = x0 + w / 2, m = h / 100;
    at.set(key, [x0 / W, w / W, 1 - (y0 + h) / H, h / H]);
    if (kind === 1) {                       // R4-1: a red ring round the limit in black, on white with a black rule
      ctx.fillStyle = "#f4f4ef"; ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = "#16181a"; ctx.lineWidth = 1.6 * m; ctx.strokeRect(x0 + 2 * m, y0 + 2 * m, w - 4 * m, h - 4 * m);
      const r = w * 0.43, cy = y0 + h / 2;
      ctx.strokeStyle = "#c3161c"; ctx.lineWidth = r * 0.2; ctx.beginPath(); ctx.arc(cx, cy, r - r * 0.1, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = "#16181a"; fitText(ctx, key.slice(1), cx, cy + r * 0.06, Math.round(r * 0.95), r * 1.45);
    } else if (kind === 2) {                // R2-2: a white arrow on black, ONE WAY in black in its shaft
      ctx.fillStyle = "#16181a"; ctx.fillRect(x0, y0, w, h);
      const dir = key[1] === "1" ? 1 : -1, cy = y0 + h / 2, tip = cx + dir * w * 0.45, neck = cx + dir * w * 0.25;
      ctx.fillStyle = "#f4f4ef";
      ctx.fillRect(Math.min(cx - dir * w * 0.44, neck), cy - h * 0.24, Math.abs(neck - (cx - dir * w * 0.44)), h * 0.48);
      ctx.beginPath(); ctx.moveTo(tip, cy); ctx.lineTo(neck, cy - h * 0.4); ctx.lineTo(neck, cy + h * 0.4); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#16181a"; fitText(ctx, "ONE WAY", (cx - dir * w * 0.44 + neck) / 2, cy + h * 0.02, Math.round(h * 0.36), w * 0.6);
    } else {                                // R2-4: a red disc with a white bar over NO ENTRY, on white
      ctx.fillStyle = "#f4f4ef"; ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = "#16181a"; ctx.lineWidth = 1.4 * m; ctx.strokeRect(x0 + 2 * m, y0 + 2 * m, w - 4 * m, h - 4 * m);
      const r = w * 0.4, cy = y0 + h * 0.38;
      ctx.fillStyle = "#c3161c"; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#f4f4ef"; ctx.fillRect(cx - r * 0.72, cy - r * 0.17, r * 1.44, r * 0.34);
      ctx.fillStyle = "#16181a"; fitText(ctx, "NO ENTRY", cx, y0 + h * 0.86, Math.round(h * 0.13), w * 0.84);
    }
  });
  return { tex: canvasTexture(cv), cell: key => at.get(key) };
}

export const buildStreetLife = (...a) => whole(signalPieces(...a));
export function* signalPieces(scene) {
  if (group) { scene.remove(group); group.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); group = null; }
  lamps = null; heads = []; lastT = -1;
  const F = city.data?.footpath;
  if (S.scene !== "cbd" || !F?.signals) return;
  const low = quality === "low";
  group = new THREE.Group();
  const { width, height } = city.data.meta, ox = width / 2, oz = height / 2;
  const std = o => new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0.2, ...o }), mud = o => muddy(std(o));   // (mud: what the flood reaches wears it afterwards)
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const seg = low ? 6 : 10;
  const cyl = new THREE.CylinderGeometry(1, 1, 1, seg).translate(0, 0.5, 0);
  const disc = new THREE.CylinderGeometry(1, 1, 1, low ? 8 : 14).rotateX(Math.PI / 2);   // lying along local z

  // Parts: [position, heading, scale] (heading h turns local +z toward (sin h, cos h)), plus extra per-instance data.
  const P = { pole: [], arm: [], housing: [], board: [], rim: [], cleat: [], visor: [], lamp: [], ped: [], button: [], blade: [], plate: [], rplate: [], bollard: [], timber: [], cap: [], clamp: [] };
  // Posts that carry other signs' plates (footpath.json mounts): per host kind (0 signals, 1 names, 2 parking), the
  // pole's instance, where it stands and its radius.
  const hostPole = [new Map(), new Map(), new Map()];
  const put = (list, x, z, h, a, c, y, sx, sy, sz, extra) => {
    const cs = Math.cos(h), sn = Math.sin(h), px = x + a * cs + c * sn, pz = z - a * sn + c * cs;
    list.push([new THREE.Vector3(px, y, pz), h, new THREE.Vector3(sx, sy, sz), extra]);
  };

  // Nothing stands where a deck passes lower than its top (a post on the street under a viaduct's end would come up
  // through the road on it).
  const covered = (x, z, y0, h) => deckOver(x, z) < y0 + h + 0.3;
  // ---------- signals ----------
  for (const [si, s] of F.signals.entries()) { yield;
    const x = s[0] - ox, z = s[1] - oz, y0 = standAt(x, z), arm = s[2];
    if (covered(x, z, y0, arm ? 6.6 : 4.1)) continue;
    const hs = []; for (let k = 5; k < s.length; k += 5) hs.push(s.slice(k, k + 5));
    const veh = hs.some(h => h[0] !== 3);
    const used = [];                                 // headings taken on the post, and how high
    let top = veh ? 4.1 : 3.3;
    if (arm) top = 6.6;
    const pi = P.pole.length;
    put(P.pole, x, z, 0, 0, 0, y0, arm ? 0.12 : 0.057, top, arm ? 0.12 : 0.057);
    if (arm) {
      const h = Math.atan2(s[3], s[4]);              // local +z along the arm
      put(P.arm, x, z, h, 0, arm / 2, y0 + 6.3, 0.14, 0.14, arm);
    }
    for (const [type, fx, fz, g, ph] of hs) {
      const h = Math.atan2(fx, fz);
      if (type === 2) {                              // at the end of the arm, hanging under it
        const ax = x + s[3] * (arm - 0.3), az = z + s[4] * (arm - 0.3), yc = y0 + 4.95;
        signalHead(ax, az, h, yc, g, ph, 1.4);
        put(P.pole, ax, az, 0, 0, 0, yc + 1.2, 0.04, 0.05 + 6.3 - 4.95 - 1.2, 0.04);
        continue;
      }
      // Several heads facing about the same way on one post stack up it.
      let lift = 0; for (const [uh, ut] of used) if (Math.abs(Math.atan2(Math.sin(uh - h), Math.cos(uh - h))) < 0.6 && (ut === 3) === (type === 3)) lift += type === 3 ? 0.6 : -0.95;
      used.push([h, type]);
      if (type === 1) signalHead(x + fx * 0.2, z + fz * 0.2, h, y0 + 3.2 + lift, g, ph, 1);
      else {
        const yc = y0 + 2.2 + lift, px = x + fx * 0.2, pz = z + fz * 0.2;
        put(P.ped, px, pz, h, 0, 0, yc, 0.3, 0.56, 0.2);
        for (const [k, dy] of [[1, 0.41], [0, 0.15]]) {                 // red man above, walking man below
          heads.push({ ped: true, g, ph, i: P.lamp.length, k });
          put(P.lamp, px, pz, h, 0, 0.105, yc + dy, 0.1, 0.1, 0.02);
        }
        put(P.button, x - fx * 0.08, z - fz * 0.08, h, 0, 0, y0 + 0.88, 0.1, 0.24, 0.07);   // push button, 1 m up, on the footpath side
      }
      if (!arm && type === 3 && lift + 2.85 > top) top = lift + 2.85;
    }
    P.pole[pi][2].y = top;
    hostPole[0].set(si, { pi, x, z, y0, r: arm ? 0.12 : 0.057 });
  }
  // A three-aspect lantern at the top of its post (BCC BSD-4122: about 0.87 m tall, 200 mm lenses; 300 mm on mast
  // arms, s = 1.4): housing, a black target board with a white border, three lenses with visors.
  function signalHead(x, z, h, y, g, ph, s) {
    put(P.housing, x, z, h, 0, 0, y, 0.28 * s, 0.87 * s, 0.24 * s);
    if (!low) {
      put(P.rim, x, z, h, 0, -0.13 * s, y - 0.11 * s, 0.6 * s, 1.09 * s, 0.02);
      put(P.board, x, z, h, 0, -0.12 * s, y - 0.08 * s, 0.54 * s, 1.03 * s, 0.02);
    }
    for (let k = 0; k < 3; k++) {                                       // red, amber, green from the top
      const yc = y + (0.72 - k * 0.285) * s, st = 2 - k;
      heads.push({ ped: false, g, ph, i: P.lamp.length, k: st });
      put(P.lamp, x, z, h, 0, 0.125 * s, yc, 0.1 * s, 0.1 * s, 0.02);
      if (!low) put(P.visor, x, z, h, 0, 0.2 * s, yc + 0.1 * s, 0.24 * s, 0.015, 0.16 * s);
    }
  }

  // ---------- street name blades ----------
  const bladeData = [], bladeNames = new Map();
  for (const [ni, [lx, ly, ax, ay, bx, by, na, nb, onPole]] of F.names.entries()) { yield;
    const x = lx - ox, z = ly - oz, y0 = standAt(x, z);
    const base = onPole ? 4.55 : 2.75;
    if (covered(x, z, y0, base + 0.3)) continue;
    if (!onPole) { hostPole[1].set(ni, { pi: P.pole.length, x, z, y0, r: 0.03 }); put(P.pole, x, z, 0, 0, 0, y0, 0.03, base + 0.3, 0.03); }
    else put(P.pole, x, z, 0, 0, 0, y0 + 4.0, 0.03, base + 0.3 - 4.0, 0.03);
    [[ax, ay, na, 0], [bx, by, nb, 0.25]].forEach(([ux, uy, name, dy]) => {
      // Out from the post along the street (each blade turned toward the corner's own side), 100 mm letters.
      const L = bladeLength(name), h = Math.atan2(-uy, ux);   // local x along the street
      put(P.blade, x, z, h, 0.04 + L / 2, 0, y0 + base + dy, L, 0.2, 0.025);
      put(P.cleat, x, z, h, 0.06, 0, y0 + base + dy + 0.01, 0.08, 0.22, 0.05);
      if (!bladeNames.has(name)) bladeNames.set(name, bladeNames.size);
      bladeData.push(bladeNames.get(name), L / 0.2);
    });
  }

  // ---------- Council's parking signs ----------
  const plateCode = [];
  // A parking plate: 35° to the kerb line, facing traffic approaching on this side (Council's spec: 20–45°). Keeping
  // left, that traffic comes from the +(tx, ty) side; the road lies toward (ty, −tx).
  const plateHeading = (tx, ty) => { const c = Math.cos(0.61), sn = Math.sin(0.61); return Math.atan2(c * ty + sn * tx, -c * tx + sn * ty); };
  // Clamps round the post at a plate's top and bottom, so a post seen from behind a plate still reads as carrying one.
  const clamps = (x, z, y0, b, t, r) => { if (!low) for (const y of [b + 0.06, t - 0.1]) put(P.clamp, x, z, 0, 0, 0, y0 + y, r + 0.012, 0.04, r + 0.012); };
  for (const [pi_, s] of F.psigns.entries()) { yield;
    // Plates stand 35° to the kerb line, facing traffic approaching on this side (Council's spec: 20–45°). Keeping
    // left, that traffic comes from the +(tx, ty) side; (ux, uz) points to the road.
    const x = s[0] - ox, z = s[1] - oz, y0 = standAt(x, z), plates = s.slice(4);
    const ux = s[3], uz = -s[2], c = Math.cos(0.61), sn = Math.sin(0.61), h = Math.atan2(c * ux + sn * s[2], c * uz + sn * s[3]);
    if (covered(x, z, y0, 2.58 + (plates.length - 1) * 0.47)) continue;
    hostPole[2].set(pi_, { pi: P.pole.length, x, z, y0, r: 0.03 });
    put(P.pole, x, z, 0, 0, 0, y0, 0.03, 2.58 + (plates.length - 1) * 0.47, 0.03);
    plates.forEach((k, n) => {
      const top = 2.56 + (plates.length - 1 - n) * 0.47;
      put(P.plate, x, z, h, 0, 0.035, y0 + top, 0.225, 0.45, 0.015);
      clamps(x, z, y0, top - 0.45, top, 0.03);
      plateCode.push(k >> 2, k & 3);
    });
  }

  // ---------- road signs from OSM ----------
  // Speed limits and no entry face the traffic they speak to; one-way plates hang back to back on one post, along
  // the one-way road. Bottom edge 2.1 m up (one way 2.3 m, above a plate on the same post is left out).
  const roadCode = [], posts = new Map();
  for (const [lx, ly, fx, fy, kind, v] of F.rsigns || []) { yield;
    const x = lx - ox, z = ly - oz, y0 = standAt(x, z), [w, hgt] = ROAD[kind], bot = kind === 2 ? 2.3 : 2.1;
    if (covered(x, z, y0, bot + hgt)) continue;
    const pk = `${lx},${ly}`;
    if (!posts.has(pk)) { posts.set(pk, P.pole.length); put(P.pole, x, z, 0, 0, 0, y0, 0.03, bot + hgt, 0.03); }
    else { const pl = P.pole[posts.get(pk)]; pl[2].y = Math.max(pl[2].y, bot + hgt); }
    put(P.rplate, x, z, Math.atan2(fx, fy), 0, 0.035, y0 + bot + hgt, w, hgt, 0.012);
    clamps(x, z, y0, bot, bot + hgt, 0.03);
    roadCode.push(roadKey(kind, v));
  }

  // ---------- plates on shared posts (footpath.json mounts) ----------
  // On the host post where it is drawn, raised if need be; else (a host left out under a deck) on a post of their own
  // where they stood.
  const own = new Map();
  for (const [kind, hi, bot, lx, ly, type, a, b, c, d] of F.mounts || []) { yield;
    let host = hostPole[kind].get(hi);
    if (!host) {
      const k = `${lx},${ly}`, x = lx - ox, z = ly - oz;
      if (!own.has(k)) { const y0 = standAt(x, z); if (covered(x, z, y0, 3)) { own.set(k, null); continue; } own.set(k, { pi: P.pole.length, x, z, y0, r: 0.03 }); put(P.pole, x, z, 0, 0, 0, y0, 0.03, 2.5, 0.03); }
      host = own.get(k); if (!host) continue;
    }
    const { x, z, y0, r } = host, pole = P.pole[host.pi];
    if (type === 0) {
      const h = plateHeading(a, b);
      put(P.plate, x, z, h, 0, r + 0.008, y0 + bot + 0.45, 0.225, 0.45, 0.015);
      plateCode.push(c >> 2, c & 3);
      pole[2].y = Math.max(pole[2].y, pole[0].y - y0 + bot + 0.47);
      clamps(x, z, y0, bot, bot + 0.45, r);
    } else {
      const [w, hgt] = ROAD[c], h = Math.atan2(a, b);
      put(P.rplate, x, z, h, 0, r + 0.007, y0 + bot + hgt, w, hgt, 0.012);
      roadCode.push(roadKey(c, d));
      pole[2].y = Math.max(pole[2].y, pole[0].y - y0 + bot + hgt + 0.02);
      clamps(x, z, y0, bot, bot + hgt, r);
    }
  }

  // ---------- bollards ----------
  for (let k = 0; k < F.bollards.length; k += 2) { yield;
    const x = F.bollards[k] - ox, z = F.bollards[k + 1] - oz, y0 = standAt(x, z);
    if (covered(x, z, y0, 1)) continue;
    if (k >= (F.timber ?? 1e9)) { put(P.timber, x, z, Math.atan2(0.5118, 0.8591), 0, 0, y0, 0.13, 1.12, 0.1); continue; }   // (Fish Lane's, square to it)
    put(P.bollard, x, z, 0, 0, 0, y0, 0.11, 1.0, 0.11);
    put(P.cap, x, z, 0, 0, 0, y0 + 0.9, 0.115, 0.06, 0.115);
  }

  // ---------- materials ----------
  // Lettering is drawn once into two canvas atlases (white on Council blue for the blades, the plates' designs on
  // white) and mipmapped, so it stays readable close up and settles to an even tone from afar without crawling.
  const bladeMat = std({ color: 0x1d4f9c, roughness: 0.45, metalness: 0.1 });
  if (bladeData.length) {
    const A = bladeAtlas([...bladeNames.keys()], low ? 0.5 : 1), d = [];
    for (let k = 0; k < bladeData.length; k += 2) d.push(...A.cell(bladeData[k], bladeData[k + 1]));
    const c = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(d), 4));
    bladeMat.colorNode = texture(A.tex, vec2(c.x.add(uv().x.mul(c.y)), c.z.add(uv().y.mul(c.w)))).rgb;
  }
  // Parking plates: the design from the atlas on the face toward the traffic, an arrow drawn over its foot, and a
  // plain galvanised back.
  const plateMat = std({ color: 0xf4f4ef, roughness: 0.5, metalness: 0 });
  if (plateCode.length && F.pdesigns) {
    const A = plateAtlas(F.pdesigns, low ? 0.5 : 1), d = [];
    for (let k = 0; k < plateCode.length; k += 2) d.push(...A.cell(plateCode[k]), plateCode[k + 1], F.pdesigns[plateCode[k]][0]);
    const c = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(d), 4));
    const u = uv().x, v = uv().y, w = max(fwidth(v).mul(1.2), 0.003);
    const face = texture(A.tex, vec2(c.x.add(u.mul(A.du)), c.y.add(v.mul(A.dv)))).rgb;
    // Arrow: a shaft across the foot, heads at the left (1), right (2) or both (3) ends.
    const inBand = (x, lo, hi) => clamp(x.sub(lo).div(w), 0, 1).mul(clamp(float(hi).sub(x).div(w), 0, 1));
    const ar = c.z, left = step(0.5, ar).mul(step(ar, 1.5).add(step(2.5, ar))), right = step(1.5, ar);
    const dy = abs(v.sub(0.115));
    const shaft = inBand(u, 0.26, 0.74).mul(inBand(dy, -1, 0.014)).mul(step(0.5, ar));
    const headL = inBand(u, 0.17, 0.33).mul(inBand(dy, -1, u.sub(0.17).mul(0.36))).mul(left);
    const headR = inBand(u, 0.67, 0.83).mul(inBand(dy, -1, float(0.83).sub(u).mul(0.36))).mul(right);
    const arrow = clamp(shaft.add(headL).add(headR), 0, 1);
    const [r, g, b] = INK.map(h => new THREE.Color(h)).map(q => vec3(q.r, q.g, q.b));
    const ink = mix(mix(r, g, step(0.5, c.w)), b, step(1.5, c.w));
    const front = step(0.5, normalLocal.z);
    plateMat.colorNode = mix(vec3(0.55, 0.57, 0.58), mix(face, ink, arrow), front);
  }
  // Road signs: the design on the face, galvanised grey behind.
  const roadMat = std({ color: 0xf4f4ef, roughness: 0.5, metalness: 0 });
  if (roadCode.length) {
    const A = roadAtlas([...new Set(roadCode)], low ? 0.5 : 1), d = [];
    for (const key of roadCode) d.push(...A.cell(key));
    const c = instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(d), 4));
    const face = texture(A.tex, vec2(c.x.add(uv().x.mul(c.y)), c.z.add(uv().y.mul(c.w)))).rgb;
    roadMat.colorNode = mix(vec3(0.55, 0.57, 0.58), face, step(0.5, normalLocal.z));
  }
  // Lamps: unlit, per-instance colour (lit or dark lens), brighter after dark.
  const lampMat = new THREE.MeshBasicNodeMaterial({ color: 0xffffff });
  lampMat.colorNode = vec3(1).mul(uNight.mul(1.2).add(1));

  const make = (list, geo, mat, shadow = true) => {
    if (!list.length) return null;
    const m = new THREE.InstancedMesh(geo, mat, list.length), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), M = new THREE.Matrix4();
    list.forEach(([p, h, s], k) => m.setMatrixAt(k, M.compose(p, q.setFromAxisAngle(up, h), s)));
    m.castShadow = shadow && !low; m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const dark = std({ color: 0x1c1f21, roughness: 0.55, metalness: 0.3 });
  make(P.pole, cyl, mud({ color: 0x8d9296, roughness: 0.45, metalness: 0.6 }));
  make(P.arm, box.clone().translate(0, -0.5, 0), std({ color: 0x8d9296, roughness: 0.45, metalness: 0.6 }));
  make(P.housing, box, dark);
  make(P.rim, box, std({ color: 0xe8e8e2, roughness: 0.6, metalness: 0 }));
  make(P.board, box, std({ color: 0x141617, roughness: 0.7, metalness: 0 }));
  make(P.cleat, box.clone().translate(0, -0.5, 0), std({ color: 0xe8b511, roughness: 0.5, metalness: 0.1 }), false);
  make(P.visor, box, dark, false);
  make(P.ped, box, dark);
  make(P.button, box, mud({ color: 0x3a3f43, roughness: 0.5, metalness: 0.4 }), false);
  make(P.blade, box.clone().translate(0, -0.5, 0), bladeMat);
  make(P.plate, box.clone().translate(0, -0.5, 0), plateMat);
  make(P.rplate, box.clone().translate(0, -0.5, 0), roadMat);
  make(P.bollard, cyl, mud({ color: 0x2b2f31, roughness: 0.5, metalness: 0.5 }));
  make(P.timber, new THREE.CylinderGeometry(0.72, 1, 1, 4).rotateY(Math.PI / 4).scale(1.1, 1, 1.1).translate(0, 0.5, 0).toNonIndexed(), mud({ color: 0x8f5430, roughness: 0.8, metalness: 0 }));
  make(P.cap, cyl, mud({ color: 0xb9bdbf, roughness: 0.3, metalness: 0.8 }), false);
  // clamps: six open sides, 12 triangles (there are about 6,000)
  make(P.clamp, new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, 0.5, 0), std({ color: 0x5d6266, roughness: 0.5, metalness: 0.6 }), false);
  lamps = make(P.lamp, disc, lampMat, false);
  if (lamps) { for (let i = 0; i < P.lamp.length; i++) lamps.setColorAt(i, DARK[0]); }
  scene.add(group);
}

// Each frame: the aspects (a few times a second), and hiding it all from far off.
export function updateStreetLife(camera, target, walking) {
  if (!group) return;
  group.visible = walking || camera.position.distanceTo(target) < SHOW;
  if (!group.visible || !lamps) return;
  const t = performance.now() / 1000;
  if (t - lastT < 0.25) return;
  lastT = t;
  const blink = Math.floor(t * 2) % 2 === 0;
  for (const hd of heads) {
    let c;
    if (deadSignals.has(hd.g)) c = DEAD.copy(hd.ped ? PED_DARK[hd.k] : DARK[hd.k]).multiplyScalar(0.35 - 0.33 * uNight.value);   // (these colours aren't shaded: a dead lens at dusk glowed)
    else if (hd.ped) {
      const w = walkState(hd.g, hd.ph, t);
      const on = hd.k === 0 ? w === 0 : w === 2 || (w === 1 && blink);
      c = on ? PED_LIT[hd.k] : PED_DARK[hd.k];
    } else c = signalState(hd.g, hd.ph, t) === hd.k ? LIT[hd.k] : DARK[hd.k];
    lamps.setColorAt(hd.i, c);
  }
  lamps.instanceColor.needsUpdate = true;
}

// For console checks: counts of what was drawn.
export const streetLifeCounts = () => group ? group.children.map(m => m.count) : null;
export const streetLifeGroup = () => group;
