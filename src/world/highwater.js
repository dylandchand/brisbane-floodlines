// Flood lines on the walls: where each real flood (Feb 2022, Jan 2011, Jan 1974) reached beside a building, a thin
// cream line painted along its walls at that height, the year stencilled above it every 15 m, as Brisbane marks its
// floods on pubs and posts. The model's highest water at each place (spots.bin: each recording's deepest water per
// cell, ground + that depth), not surveyed marks. Drawn by the facade shaders (world/city.js, the landmarks share
// them), never on the ground (its shader is at WebGPU's 16 sampled textures, and the tide line marks the ground).
//
// One texture per tile (RGBA float, one texel per model cell, read with textureLoad): R, G, B the highest surface of
// 2022, 2011 and 1974 (m AHD), A which of the three reach the cell (bits 1, 2, 4), plus 8 on building cells. A cell carries a flood when:
// - water stood 5 cm or more on it at that flood's worst (its own surface), or it is river (the held river's peak
//   along the slope, validate.js peakSurface: recordings don't store the held cells);
// - else it is a building (the model's walls are never wet) with such a cell within 10 m: the highest of them, so the
//   walls beside the water carry the line;
// - else it is dry open ground with such a cell within 10 m standing at or above that water (a line there would lie
//   under its footpath, which the shader leaves out); dry ground below it was never reached (a pocket the water
//   didn't get into) and carries nothing, so no wall beside it claims a flood it never saw.
// Read bilinearly over the cells that carry the flood (renormalised), so the line follows the water's own small slope
// and an edge fades over a cell instead of pulling the line to a made-up height. A wall reads the cells round a point
// OUT m in front of it (its own street), not round the wall itself: a building cell carries the highest water within
// 10 m on any side, so read at the wall a line could come from water round a corner or behind the building and stand
// over dry ground it never reached (about 4% of walls did, by up to 2.6 m). So in front of a wall the open cells decide
// on their own (a dry one below the water lowers the share that carries the line), and building cells count only where
// no open cell is near (a lane narrower than a cell).
//
// The flood that plays shows as water; its own line appears where the water has been at its worst there and has since
// dropped below it (a second texture, R8: per cell 1 once the recording's running peak has reached that flood's peak,
// updated as the recording plays), so it never shows a height the water hasn't reached yet. In the live model the
// playing flood's line is left out.
import * as THREE from "three/webgpu";
import { quality } from "../render/engine.js";
import { Fn, If, materialColor, materialRoughness, materialMetalness, positionWorld, sin, vec4, textureLoad, texture, ivec2, vec2, vec3, float, floor, fract, mod, min, max, abs, clamp, step, smoothstep, mix, dot, dFdx, dFdy, fwidth, uniform, cameraPosition } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { DEPTH } from "../sim/replay.js";
import { EVENTS, peakSurface } from "../sim/validate.js";
import { W, groundCell } from "./layout.js";

// The three real floods, in the texture's channel order.
export const FLOODS = [
  { key: "2022", year: 2022, text: "FEB 2022" },
  { key: "2011", year: 2011, text: "JAN 2011" },
  { key: "1974", year: 1974, text: "JAN 1974" },
];
const WET = 0.05, REACH = 2;                    // m of water to count; cells (10 m at 5 m) a wall takes the water from
export const OUT = 3;                           // m in front of a wall where its line is read (about the middle of the next cell)
// How it is drawn (decided 21 Dec 2026 from eye-level views; see CLAUDE.md "Flood lines on the walls"):
export const LINE = 0.04;                       // the painted line's width, m (±2 cm round the flood's surface)
export const TEXT_H = 0.2, TEXT_GAP = 0.03;     // stencil cell height and its gap above the line, m
export const PERIOD = 15;                       // m along a wall between one flood's stencils (the three take turns, 5 m apart)
const NEAR = 320, FAR = 420;                    // the lines fade out between these distances from the camera, m (the map
                                                // view looks at walls 250–350 m off)
export const PAINT = new THREE.Color("#ece3c4"); // cream paint
export const NIGHT_GLOW = 0.12;                 // linear emissive after dark: the paint catches the street's light and still reads pale, over lit glass too

export const uLines = uniform(1);               // the "Past flood lines" switch
export const uPlay = uniform(-1);               // the channel of the real flood playing (0–2), or −1
export const uPlayHide = uniform(0);            // 1: leave the playing flood's line out (the live model)
// 1: the playing flood's line shows from the start, faint and dashed, where its water hasn't reached it yet: "where it
// will stop" (ui/watch.js, watching the water rise at a building's door). Once reached it is the full line as usual.
export const uPreview = uniform(0);

// The mud a flood leaves on what stood in it: where the playing flood has been at its worst and dropped, everything below that
// height wears a film of silt, darkest in a band along the top, dark and wet at first and paler as it dries (as the ground's,
// ground.js). uMud 1 while a real flood's recording plays; uMudAge 0 at the gauge's peak … 1 thirty hours on.
export const uMud = uniform(0), uMudAge = uniform(0);
const uTop = uniform(1e4);                              // the highest any flood's line lies, m: nothing is painted or muddied over it
const uPlaySel = uniform(new THREE.Vector3());          // the playing flood's channel, as 1 of 3
export const mudColour = () => mix(vec3(0.165, 0.118, 0.07), vec3(0.36, 0.275, 0.175), uMudAge);
const hash = v => fract(sin(dot(v, vec2(127.1, 311.7))).mul(43758.5453));
const speck = v => { const i = floor(v), f = fract(v), q = f.mul(f).mul(float(3).sub(f.mul(2))); return mix(mix(hash(i), hash(i.add(vec2(1, 0))), q.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), q.x), q.y); };
// How thick it lies (0 … 1) d metres below the line's height, at u along the surface and y up it; px: a pixel's height there, m.
const film = (d0, u, y, px) => {
  const d = d0.add(speck(vec2(u.mul(1.3), 3.7)).sub(0.5).mul(0.05)).add(speck(vec2(u.mul(9), 1.3)).sub(0.5).mul(0.018)).toVar();
  const near = smoothstep(0.004, 0.03, px).oneMinus(), run = mix(float(0.5), speck(vec2(u.mul(23), y.mul(1.9))), near), blot = speck(vec2(u.mul(2.1), y.mul(2.6)));
  return smoothstep(0, max(px, 0.012), d).mul(mix(float(0.6), float(0.95), smoothstep(0.03, 0.14, d).oneMinus())).mul(run.mul(0.4).add(blot.mul(0.35)).add(0.62)).min(0.92);
};
// The mud on something standing in the street at world position p (furniture, posts, trunks: open cells). Two textures.
export function mudAt(p) {
  const tex = hwTexture(), NX = S.NX, NY = S.NY, topC = vec2(NX - 1, NY - 1), px = fwidth(p.y).toVar();
  return Fn(() => {
    const out = float(0).toVar();
    If(uMud.greaterThan(0.5).and(p.y.lessThan(uTop.mul(W.vex).add(0.1))), () => {
      const g = clamp(vec2(p.x.div(S.DX).add((NX - 1) / 2), p.z.div(S.DX).add((NY - 1) / 2)), vec2(0), topC), g0 = floor(g), f = g.sub(g0), g1 = min(g0.add(1), topC);
      // Whether water came here at all, first: a street that stayed dry skips the rest.
      const came = texture(reachTex, g.add(0.5).div(vec2(NX, NY))).level(0).r.toVar();
      If(came.greaterThan(0.001), () => {
        const t = [textureLoad(tex, ivec2(g0)), textureLoad(tex, ivec2(vec2(g1.x, g0.y))), textureLoad(tex, ivec2(vec2(g0.x, g1.y))), textureLoad(tex, ivec2(g1))];
        const w = [f.x.oneMinus().mul(f.y.oneMinus()), f.x.mul(f.y.oneMinus()), f.x.oneMinus().mul(f.y), f.x.mul(f.y)], lv = t.map(x => dot(x.xyz, uPlaySel)), has = lv.map((l, i) => step(0.01, l.abs()).mul(w[i]));
        const P = has.reduce((a, b) => a.add(b)), level = lv.reduce((a, l, i) => a.add(l.mul(has[i])), float(0)).div(max(P, 1e-4));
        const d = level.mul(W.vex).sub(p.y).toVar(), got = smoothstep(0.35, 0.65, P).mul(came).toVar();
        If(d.greaterThan(-0.06).and(got.greaterThan(0.001)), () => { out.assign(film(d, p.x.add(p.z.mul(0.7)), p.y, px).mul(got)); });   // (nothing to work out over the line, or where no water came)
      });
    });
    return out;
  })();
}
// Give a standard material the mud: over its colour, dull and rough. Its colour must be whole here (not completed by vertex or
// instance colours, which are multiplied in after a colorNode): pass those in as `tint`.
// (Not on phones: each of these is one more shader to build before the map opens, about 0.7 s in all. Walls wear it there.)
// Plain materials (no colour or roughness worked out of their own) share one set of nodes, which read each material's colour,
// roughness and metalness as three does: one shader for all of them, as they had without the mud. A set each made 44 more shaders,
// built one at a time after the map opens. So a tint must be one node kept by its caller, not a new one a call.
const plain = new Map();
let plainFor = "", plainTex = null;
export function muddy(m, tint = null) {
  if (quality === "low") return m;
  const own = m.colorNode || m.roughnessNode, now = [S.NX, S.NY, S.DX, W.vex].join(), tex = hwTexture();
  if (now !== plainFor || tex !== plainTex) { plain.clear(); plainFor = now; plainTex = tex; }   // (mudAt takes these in as numbers)
  let n = own ? null : plain.get(tint);
  if (!n) {
    const k = mudAt(positionWorld).toVar(), c = vec3(m.colorNode || materialColor);
    n = { color: mix(tint ? c.mul(tint) : c, mudColour(), k), rough: mix(m.roughnessNode || materialRoughness, mix(float(0.5), float(0.95), uMudAge), k), metal: materialMetalness.mul(k.oneMinus()) };
    if (!own) plain.set(tint, n);
  }
  m.colorNode = n.color; m.roughnessNode = n.rough; m.metalnessNode = n.metal;
  return m;
}

let hwTex = null, reachTex = null, atlas = null;
let surf = null, bits = null, src = null, fin = null;   // CPU copies: surfaces (N × 3), bits, each cell's source cell per flood, its final depth
let ready = false;
export const highwater = { get ready() { return ready; }, get surf() { return surf; }, get bits() { return bits; } };

function hwTexture() {
  if (hwTex?.image.width === S.NX && hwTex.image.height === S.NY) return hwTex;
  hwTex?.dispose(); reachTex?.dispose();
  const n = S.NX * S.NY;
  hwTex = new THREE.DataTexture(new Float32Array(n * 4), S.NX, S.NY, THREE.RGBAFormat, THREE.FloatType);
  hwTex.magFilter = hwTex.minFilter = THREE.NearestFilter; hwTex.needsUpdate = true;
  reachTex = new THREE.DataTexture(new Uint8Array(n), S.NX, S.NY, THREE.RedFormat, THREE.UnsignedByteType);
  reachTex.magFilter = reachTex.minFilter = THREE.LinearFilter; reachTex.needsUpdate = true;
  ready = false; surf = null;
  return hwTex;
}

// The stencils: one row per flood, white on black, a stencil look (bold capitals with a gap cut across them, the
// bridges a cut-out stencil leaves).
function stencilAtlas() {
  if (atlas) return atlas;
  const CW = 512, CH = 96, cv = document.createElement("canvas");
  cv.width = CW; cv.height = CH * FLOODS.length;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  FLOODS.forEach((f, i) => {
    ctx.font = `900 ${Math.round(CH * 0.72)}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
    ctx.fillStyle = "#fff";
    const k = Math.min(1, CW * 0.94 / Math.max(1, ctx.measureText(f.text).width));
    ctx.save(); ctx.translate(CW / 2, (i + 0.52) * CH); ctx.scale(k, 1); ctx.fillText(f.text, 0, 0); ctx.restore();
    ctx.fillStyle = "#000"; ctx.fillRect(0, (i + 0.49) * CH, CW, CH * 0.05);   // the stencil's bridge
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 8; tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  atlas = { tex, aspect: CW / CH };
  return atlas;
}

// Fill the texture from spots.bin's deepest water for the three real floods ({ "2022": Uint8Array of depth codes, … },
// a missing one left out). Call after the CBD is loaded (S holds its grid).
export function buildHighwater(peaks) {
  const tex = hwTexture(), { NX, NY } = S, n = NX * NY, d = tex.image.data;
  surf = new Float32Array(n * 3); bits = new Uint8Array(n); src = FLOODS.map(() => new Int32Array(n).fill(-1)); fin = FLOODS.map(() => new Float32Array(n));
  d.fill(0);
  const off = [];
  for (let dj = -REACH; dj <= REACH; dj++) for (let di = -REACH; di <= REACH; di++) if (di * di + dj * dj <= REACH * REACH && (di || dj)) off.push([di, dj]);
  const G = new Float32Array(n);
  for (let c = 0; c < n; c++) G[c] = groundCell(c);
  FLOODS.forEach((f, k) => {
    const pk = peaks?.[f.key];
    if (!pk || pk.length !== n) return;
    const ev = EVENTS.find(e => e.year === f.year), riv = ev ? peakSurface(ev.peak) : null;
    const own = new Float32Array(n).fill(NaN);
    for (let c = 0; c < n; c++) {
      const kd = S.kind[c];
      if (kd === KIND.CHANNEL) { if (riv) own[c] = riv[c]; continue; }
      if (kd === KIND.BUILDING) continue;
      const h = DEPTH[pk[c]];
      if (h >= WET) { own[c] = G[c] + h; fin[k][c] = h; }
    }
    const S_ = src[k];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const c = j * NX + i;
      let s = own[c], from = c;
      if (s !== s) {
        s = -Infinity; from = -1;
        for (const [di, dj] of off) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue;
          const q = jj * NX + ii, v = own[q];
          if (v > s) { s = v; from = q; }
        }
        if (from < 0) continue;
        if (S.kind[c] !== KIND.BUILDING && G[c] < s - 0.02) continue;   // dry ground below the water: never reached
      }
      surf[c * 3 + k] = s; bits[c] |= 1 << k; S_[c] = from;
      d[c * 4 + k] = s;
    }
  });
  let top = -100;
  for (let c = 0; c < n; c++) { d[c * 4 + 3] = bits[c] + (S.kind[c] === KIND.BUILDING ? 8 : 0); for (let k = 0; k < 3; k++) if (bits[c] >> k & 1) top = Math.max(top, surf[c * 3 + k]); }
  uTop.value = top;
  tex.needsUpdate = true;
  ready = true;
  lastK = -2;
}

// The playing flood each frame: the channel of the real flood a recording plays (−1 for none or a what-if), its
// running peak per cell (sim.recordedPeak(): deepest water so far, m) with the frame it is at, whether the clock has
// passed the gauge peak (for the river's own cells), and whether the live model runs on from it instead.
let lastK = -2, lastPlay = -2;
export function playHighwater(play, run, frame, pastPeak, live, since = 0) {
  uPlay.value = play; uPlayHide.value = live ? 1 : 0;
  uPlaySel.value.set(play === 0 ? 1 : 0, play === 1 ? 1 : 0, play === 2 ? 1 : 0);
  uMud.value = ready && play >= 0 && !live && run && S.scene === "cbd" ? 1 : 0; uMudAge.value = Math.min(1, Math.max(0, since / 30));
  if (!ready || play < 0 || live || !run) return;
  if (frame === lastK && play === lastPlay) return;
  lastK = frame; lastPlay = play;
  const r = reachTex.image.data, from = src[play], f = fin[play], n = r.length;
  for (let c = 0; c < n; c++) {
    const q = from[c];
    r[c] = q < 0 ? 0 : S.kind[q] === KIND.CHANNEL ? (pastPeak ? 255 : 0) : run[q] >= f[q] - 0.01 ? 255 : 0;
  }
  reachTex.needsUpdate = true;
}

// CPU: whether the playing flood has reached its worst at world (x, z) (nearest cell), as the shader reads it.
export function reachedAt(x, z) {
  if (!reachTex) return false;
  const i = Math.round(x / S.DX + (S.NX - 1) / 2), j = Math.round(z / S.DX + (S.NY - 1) / 2);
  return i >= 0 && j >= 0 && i < S.NX && j < S.NY && reachTex.image.data[j * S.NX + i] > 127;
}

// CPU: the flood k's line on a wall at world (x, z) facing (nx, nz), as the shader reads it (OUT m in front), and the
// model's ground there: the open cell nearest that point, the ground the building card measures a door's water from.
export function wallLine(k, x, z, nx, nz) {
  const la = lineAt(k, x + nx * OUT, z + nz * OUT); if (!la) return null;
  const i = Math.round((x + nx * OUT) / S.DX + (S.NX - 1) / 2), j = Math.round((z + nz * OUT) / S.DX + (S.NY - 1) / 2);
  const c = Math.min(S.NY - 1, Math.max(0, j)) * S.NX + Math.min(S.NX - 1, Math.max(0, i));
  const kd = S.kind[c];
  la.ground = kd === KIND.BUILDING || kd === KIND.CHANNEL ? null : groundCell(c);
  return la;
}

// CPU: the flood k's line height at world (x, z), m AHD, and how much the cells there carry it (0–1), as the shader
// reads it. Null before the data is in.
export function lineAt(k, x, z) {
  if (!ready) return null;
  const { NX, NY, DX } = S;
  const gx = Math.min(NX - 1, Math.max(0, x / DX + (NX - 1) / 2)), gy = Math.min(NY - 1, Math.max(0, z / DX + (NY - 1) / 2));
  const i0 = Math.floor(gx), j0 = Math.floor(gy), fx = gx - i0, fy = gy - j0, i1 = Math.min(i0 + 1, NX - 1), j1 = Math.min(j0 + 1, NY - 1);
  let P = 0, s = 0, T = 0, Pb = 0, sb = 0;             // open cells: carrying weight, sum, all weight; building cells
  for (const [i, j, w] of [[i0, j0, (1 - fx) * (1 - fy)], [i1, j0, fx * (1 - fy)], [i0, j1, (1 - fx) * fy], [i1, j1, fx * fy]]) {
    const c = j * NX + i, has = bits[c] >> k & 1;
    if (S.kind[c] === KIND.BUILDING) { if (has) { Pb += w; sb += w * surf[c * 3 + k]; } continue; }
    T += w; if (has) { P += w; s += w * surf[c * 3 + k]; }
  }
  if (T > 1e-4) return P > 1e-4 ? { level: s / P, carry: P / T } : null;
  return Pb > 1e-4 ? { level: sb / Pb, carry: Pb } : null;
}

// TSL: vec4(paint, keyline, mud, 0) for this wall pixel, each 0–1 (mud: film over the wall below the playing flood's worst): how much is cream paint, and how much is the thin dark
// keyline along each line and under each stencil letter (the line's edges in shadow), so a line reads on a pale wall
// as well as a dark one. p, n: world position and normal; top: the
// wall's roof (world m); cur: the water surface drawn here now (field.js surfaceAt, m); side: 1 on walls. Within FAR
// of the camera only, in a branch (derivatives taken before it).
export function floodLinePaint({ p, n, top, cur, side }) {
  const tex = hwTexture(), reach = reachTex, { tex: atl, aspect } = stencilAtlas();
  const NX = S.NX, NY = S.NY, DX = S.DX, vex = W.vex, TW = TEXT_H * aspect;
  return Fn(() => {
    // Derivatives here, before the branch (WGSL allows them only in uniform control flow).
    const u = dot(p.xz, vec2(n.z.negate(), n.x)).toVar();              // along the wall (the facade's own u)
    const dux = dFdx(u).toVar(), duy = dFdy(u).toVar(), dyx = dFdx(p.y).toVar(), dyy = dFdy(p.y).toVar(), dPy = fwidth(p.y).toVar();
    const dist = cameraPosition.sub(p).length().toVar();
    // (The storeys over the highest line and its lettering skip the lot: most of every wall in the street.)
    const gate = max(uLines, uMud).mul(side).mul(step(dist, FAR)).mul(step(p.y, uTop.mul(vex).add(TEXT_H + TEXT_GAP + 0.1).add(dPy.mul(4))));
    const out = vec4(0).toVar();
    If(gate.greaterThan(0.5), () => {
      const topC = vec2(NX - 1, NY - 1);
      const o = p.xz.add(n.xz.mul(OUT));                             // in front of the wall, in its own street
      const g = clamp(vec2(o.x.div(DX).add((NX - 1) / 2), o.y.div(DX).add((NY - 1) / 2)), vec2(0), topC);
      const g0 = floor(g), f = g.sub(g0), g1 = min(g0.add(1), topC);
      const t = [textureLoad(tex, ivec2(g0)), textureLoad(tex, ivec2(vec2(g1.x, g0.y))), textureLoad(tex, ivec2(vec2(g0.x, g1.y))), textureLoad(tex, ivec2(g1))];
      const w = [f.x.oneMinus().mul(f.y.oneMinus()), f.x.mul(f.y.oneMinus()), f.x.oneMinus().mul(f.y), f.x.mul(f.y)];
      const bo = t.map(x => step(x.w, 7.5));                         // 1 on open cells, 0 on buildings
      const reached = texture(reach, g.add(0.5).div(vec2(NX, NY))).level(0).r;
      const fadeD = smoothstep(NEAR, FAR, dist).oneMinus();
      const hw = max(float(LINE / 2), dPy.mul(0.75)), aa = max(dPy, 0.003);
      const strength = clamp(float(LINE / 2).div(hw), 0.75, 1);     // far off the line widens to a pixel or so and dims a little
      const ew = max(float(0.008), dPy.mul(0.6));                    // keyline width, m (about a pixel far off)
      // the preview's dashes: 0.3 m of paint every 0.5 m along the wall, softened to an even tone far off
      const dA = max(abs(dux).add(abs(duy)).div(0.5), 0.02), dash = smoothstep(float(0.6).sub(dA), float(0.6).add(dA), fract(u.div(0.5))).oneMinus();
      const lv = [], vis = [];
      let paint = float(0), key = float(0), mudY = float(0), mudK = float(0);
      for (let k = 0; k < 3; k++) {
        const b = t.map(x => mod(floor(x.w.div(1 << k).add(0.01)), 2));
        // open cells decide on their own; building cells only where no open cell is in reach (see the header)
        const T = bo.reduce((a, o, i) => a.add(w[i].mul(o)), float(0));
        const Po = b.reduce((a, bk, i) => a.add(w[i].mul(bk).mul(bo[i])), float(0));
        const So = b.reduce((a, bk, i) => a.add(w[i].mul(bk).mul(bo[i]).mul(t[i]["xyz"[k]])), float(0));
        const Pb = b.reduce((a, bk, i) => a.add(w[i].mul(bk).mul(bo[i].oneMinus())), float(0));
        const Sb = b.reduce((a, bk, i) => a.add(w[i].mul(bk).mul(bo[i].oneMinus()).mul(t[i]["xyz"[k]])), float(0));
        const useOpen = step(1e-4, T);
        const P = mix(Pb, Po.div(max(T, 1e-4)), useOpen);
        const Sk = mix(Sb.div(max(Pb, 1e-4)), So.div(max(Po, 1e-4)), useOpen);
        const y = Sk.mul(vex);
        const playing = step(abs(uPlay.sub(k)), 0.5);
        const above = mix(smoothstep(0, 0.03, Sk.sub(cur)), smoothstep(0.03, 0.06, Sk.sub(cur)).mul(reached).mul(uPlayHide.oneMinus()), playing);
        // (No test against the pavement: a line under it lies under the ground mesh, which hides it, and the landmarks'
        // `street` is one level for the whole building, which on a slope cut their lines off.)
        const there = smoothstep(0.35, 0.65, P).mul(step(y, top.sub(0.1))).mul(fadeD);
        const v = there.mul(above);
        mudY = mudY.add(y.mul(playing)); mudK = mudK.add(there.mul(playing).mul(smoothstep(0.03, 0.06, Sk.sub(cur))).mul(reached).mul(uMud));
        const pre = there.mul(playing).mul(uPreview).mul(smoothstep(0, 0.03, Sk.sub(cur))).mul(reached.oneMinus());   // not reached yet
        lv.push(y); vis.push(max(v, pre.mul(0.6)));
        const dd = abs(p.y.sub(y)), vl = max(v, pre.mul(dash).mul(0.6));
        paint = max(paint, smoothstep(hw, hw.add(aa), dd).oneMinus().mul(strength).mul(vl));
        key = max(key, smoothstep(hw.add(ew), hw.add(ew).add(aa), dd).oneMinus().mul(max(v, pre.mul(dash).mul(0.5))));
      }
      // The stencil: the three floods take turns along the wall, 5 m apart, each every PERIOD m; centred in its
      // slot, standing TEXT_GAP over its line, reading left to right as you face the wall (u runs to your left).
      const q = fract(u.div(PERIOD)), slot = floor(q.mul(3)).toVar();
      const pick = a => mix(mix(a[0], a[1], step(0.5, slot)), a[2], step(1.5, slot));
      const ySel = pick(lv), vSel = pick(vis);
      const xm = q.mul(PERIOD).sub(slot.mul(PERIOD / 3).add(PERIOD / 6));
      const nx = float(0.5).sub(xm.div(TW)), ny = p.y.sub(ySel.add(hw).add(TEXT_GAP)).div(TEXT_H);
      const inBox = step(0, nx).mul(step(nx, 1)).mul(step(0, ny)).mul(step(ny, 1));
      const uv = vec2(clamp(nx, 0, 1), float(1).sub(slot.add(1).sub(clamp(ny, 0, 1)).div(3)));
      const gx = vec2(dux.negate().div(TW), dyx.div(TEXT_H * 3)), gy = vec2(duy.negate().div(TW), dyy.div(TEXT_H * 3));
      const ink = texture(atl, uv).grad(gx, gy).r;
      // the letters' shadow: the same letters 1.5 cm lower
      const ny2 = ny.add(0.015 / TEXT_H), inBox2 = step(0, nx).mul(step(nx, 1)).mul(step(0, ny2)).mul(step(ny2, 1));
      const uv2 = vec2(uv.x, float(1).sub(slot.add(1).sub(clamp(ny2, 0, 1)).div(3)));
      const ink2 = texture(atl, uv2).grad(gx, gy).r;
      const textFade = smoothstep(0.012, 0.03, dPy).oneMinus().mul(vSel);   // gone once a letter is a few pixels tall
      paint = max(paint, ink.mul(inBox).mul(textFade));
      key = max(key, ink2.mul(inBox2).mul(textFade).mul(0.8));
      const d = mudY.sub(p.y).toVar(), got = mudK.toVar(), coat = float(0).toVar();
      If(d.greaterThan(-0.06).and(got.greaterThan(0.001)), () => { coat.assign(film(d, u, p.y, dPy).mul(got)); });
      out.assign(vec4(clamp(paint, 0, 1).mul(uLines), clamp(key, 0, 1).mul(uLines), coat, 0));
    });
    return out;
  })();
}
export const paintColour = () => vec3(PAINT.r, PAINT.g, PAINT.b);
export const hwTextures = () => ({ hwTex, reachTex });
