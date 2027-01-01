// The water field the GPU draws from: one RGBA float texel per model cell.
//   R  water surface height as drawn (ground + depth, metres, before exaggeration)
//   G  depth h from the model (metres) on wet cells; on dry cells minus how far the ground stands above the water
//      surface drawn there (R), at most DRY_UNDER and at least 2 cm: a signed depth (R − G is the cell's ground within those limits)
//   B  velocity east (m/s)      A  velocity south (m/s)
// Dry cells next to water take the highest neighbouring wet surface, so the drawn surface runs on into the
// bank and meets the ground mesh at the true shoreline instead of ending in a ragged step. Dry cells away
// from water sit below the ground. The shader fades the surface out where interpolated depth reaches zero,
// so the run-on never shows water where the model has none. Interpolated, the signed depth crosses zero part
// way between a wet cell and a dry one, in proportion to how deep the one is and how high the other stands, so
// that fade follows a curve through the cells; with 0 on every dry cell it crossed at the dry cell's centre, and
// the water's edge (and the light on it) followed the 5 m cells in steps. (A dry cell lower than the water
// beside it, a pocket the water hasn't reached, holds 2 cm under zero, so it stays dry.)
import * as THREE from "three/webgpu";
import { textureLoad, texture, ivec2, vec2, clamp, floor, min, mix, float, uniform } from "three/tsl";
import { S, KIND } from "../sim/solver.js";
import { HOUSE_H, WALL } from "../sim/terrain.js";
import { flow, sim } from "../sim/client.js";
import { drawn, drawnRain, rainWetAt } from "../world/weather.js";
import { evenCells, sampleCells, ledges } from "../world/layout.js";

const WET = 0.005, DRY_UNDER = 1.5;
export let fieldTex = null;
let eta = new Float32Array(0), wide = new Float32Array(0);
const DRY_ETA = -1048576;                            // no water on the cell (a number a 32-bit float holds exactly)

// The texture for this grid, made once per grid size, so materials built before the water (the city and
// ground read the water line from it) and the water itself share one.
export function fieldTexture() {
  if (fieldTex?.image.width === S.NX && fieldTex.image.height === S.NY) return fieldTex;
  fieldTex?.dispose();
  fieldTex = new THREE.DataTexture(new Float32Array(S.NX * S.NY * 4), S.NX, S.NY, THREE.RGBAFormat, THREE.FloatType);
  fieldTex.magFilter = fieldTex.minFilter = THREE.NearestFilter;
  return fieldTex;
}

export function buildField() {
  fieldTexture();
  eta = new Float32Array(S.NX * S.NY);
  updateField();
  return fieldTex;
}

// TSL: the water surface (m, before exaggeration) at world position p, bilinear over cells. Beside water it is
// the neighbouring water's level; well away from water it lies 1.5 m under the ground.
export const surfaceAt = p => surfaceDepthAt(p).x;
// The same with the signed depth beside it (as depthAt gives it: −1.5 well away from water), for the same four reads.
export function surfaceDepthAt(p) {
  const tex = fieldTexture(), top = vec2(S.NX - 1, S.NY - 1), load = g => textureLoad(tex, ivec2(g)).xy;
  const g = clamp(vec2(p.x.div(S.DX).add((S.NX - 1) / 2), p.z.div(S.DX).add((S.NY - 1) / 2)), vec2(0), top);
  const g0 = floor(g), f = g.sub(g0), g1 = min(g0.add(1), top);
  return mix(mix(load(g0), load(vec2(g1.x, g0.y)), f.x), mix(load(vec2(g0.x, g1.y)), load(g1), f.x), f.y);
}

// TSL: the signed depth (channel G) at world xz, bilinear over cells: above 0 where water is drawn.
export function depthAt(xz) {
  const tex = fieldTexture(), top = vec2(S.NX - 1, S.NY - 1), load = g => textureLoad(tex, ivec2(g)).y;
  const g = clamp(vec2(xz.x.div(S.DX).add((S.NX - 1) / 2), xz.y.div(S.DX).add((S.NY - 1) / 2)), vec2(0), top);
  const g0 = floor(g), f = g.sub(g0), g1 = min(g0.add(1), top);
  return mix(mix(load(g0), load(vec2(g1.x, g0.y)), f.x), mix(load(vec2(g0.x, g1.y)), load(g1), f.x), f.y);
}

// ---------- wet ground ----------
// Ground that has been under water stays wet for a few hours after it leaves, and a flood leaves mud behind. Per
// cell, in a second texture (RGBA8, read with linear filtering, so wet ground fades out over a cell or so):
//   R  wetness: 1 while water stands on the cell, then falling to 0 over DRY seconds of the flood's own clock
//   G  silt: how deep the water stood at its deepest so far (0 at 5 cm … 1 at 0.6 m): how thick the mud lies
//   B  the mud's age: 0 while water stands, rising to 1 over MUD seconds after it leaves (dark wet mud, drying paler
//      over days)
//   A  the deepest water so far, signed like the field's depth (on a dry cell beside reached ones, minus how far its
//      ground stands above the highest surface they reached), ±PEAK, 128 = 0: its zero is the highest edge the water
//      reached, where the ground shader draws the tide line
// Rain wets all ground, the live model's or the weather record's (world/weather.js) (uRainWet: up over ten simulated minutes of rain, dry again over two hours).
// Drawn for the look: the model knows where and how deep the water stood, not how fast paving dries or how much
// mud a flood leaves. After a scrub, ground that was flooded before the new moment and is dry now is taken to have
// dried when the river beside it last fell below its ground (the recording's gauge levels along the river's slope;
// half an hour before the new moment when the river never stood that high, as for pockets filled by the drains); a
// recording's running peak (the player's) gives the deepest water exactly.
const DRY = 4 * 3600, JUMP = 1800, MUD = 48 * 3600, PEAK = 0.4;
export let wetTex = null;
export const uRainWet = uniform(0);
let lastWet = new Float32Array(0), deepest = new Float32Array(0), pkUsed = new Float32Array(0), wetT = NaN, wxOn = false;
function wetTexture() {
  if (wetTex?.image.width === S.NX && wetTex.image.height === S.NY) return wetTex;
  wetTex?.dispose();
  wetTex = new THREE.DataTexture(new Uint8Array(S.NX * S.NY * 4), S.NX, S.NY, THREE.RGBAFormat, THREE.UnsignedByteType);
  wetTex.magFilter = wetTex.minFilter = THREE.LinearFilter;
  wetTex.needsUpdate = true;
  return wetTex;
}
// TSL: { wet, silt, age, peak } at world position p (wet, silt and age 0 … 1; peak the signed deepest water in metres,
// ±0.4); wet includes the rain's, where the ground is open to it (open: 0 under an awning or a deck … 1). Read as a cubic B-spline over the cells (four bilinear reads of the one texture, so no
// texture is added): read bilinearly, the edge of ground the flood had wet (and the puddles and gloss on it) followed
// the 5 m cells in steps. warp (metres, optional) moves the read point, to rag the edge.
export function wetAt(p, warp = null, open = float(1)) {
  const tex = wetTexture(), N = vec2(S.NX, S.NY), q = warp ? p.xz.add(warp) : p.xz;
  const c = vec2(q.x.div(S.DX).add((S.NX - 1) / 2), q.y.div(S.DX).add((S.NY - 1) / 2)), i = floor(c), f = c.sub(i);
  const f2 = f.mul(f), f3 = f2.mul(f), g = f.oneMinus(), w0 = g.mul(g).mul(g).div(6), w3 = f3.div(6);
  const w1 = f3.mul(3).sub(f2.mul(6)).add(4).div(6), w2 = float(1).sub(w0).sub(w1).sub(w3);
  const s0 = w0.add(w1), s1 = w2.add(w3);
  const o0 = i.sub(0.5).add(w1.div(s0)).div(N), o1 = i.add(1.5).add(w3.div(s1)).div(N);
  const T = (x, y) => texture(tex, vec2(x, y));
  const t = T(o0.x, o0.y).mul(s0.x).add(T(o1.x, o0.y).mul(s1.x)).mul(s0.y).add(T(o0.x, o1.y).mul(s0.x).add(T(o1.x, o1.y).mul(s1.x)).mul(s1.y));
  return { wet: t.r.max(uRainWet.mul(open)), silt: t.g, age: t.b, peak: t.a.mul(255).sub(128).div(127).mul(PEAK) };
}
// After a jump, when the river beside each cell last stood above its ground (s, recording time) or null: from the
// recording's gauge levels and the river's slope (as solver.js riverLevel), by cells grouped in quarter kilometres
// along the river. Per group the running maximum of the level from each frame to now falls with the frame, so the
// last frame with the river at or above a ground is found by bisection.
function dryGuess(t) {
  const H = sim.recording?.header;
  if (!H?.stage?.length) return null;
  const step = H.step, kNow = Math.min(H.stage.length - 1, Math.floor(t / step)), km = S.riverKm, prof = S.profile;
  const groups = new Map();
  const levels = b => {
    let m = groups.get(b);
    if (m) return m;
    m = new Float32Array(kNow + 1);
    const d = b / 4;
    for (let k = 0; k <= kNow; k++) {
      const st = H.stage[k];
      let lv = st;
      if (km && prof) { const [up, down] = prof(st - S.rise); lv = st + d * (d > 0 ? up : down); }
      m[k] = lv;
    }
    for (let k = kNow - 1; k >= 0; k--) m[k] = Math.max(m[k], m[k + 1]);
    groups.set(b, m);
    return m;
  };
  return c => {
    const m = levels(km && prof ? Math.round(km[c] * 4) : 0), g = GR[c] + 0.02;
    if (m[0] < g || m[kNow] >= g) return null;               // never that high (the drains, rain), or still is
    let lo = 0, hi = kNow;                                   // m[lo] ≥ g > m[hi]
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (m[mid] >= g) lo = mid; else hi = mid; }
    return Math.min(t, (lo + 1) * step);
  };
}
// The signed deepest-water byte for cell c (channel A).
function peakByte(c) {
  const { NX, NY } = S, i = c % NX, j = (c - i) / NX;
  let v;
  const ev = evenCells(), off = ev ? ev[c] : 0;               // (the mud stops where the drawn water did: updateField)
  if (deepest[c] > 0.02) v = Math.max(-PEAK, Math.min(PEAK, deepest[c] - off));
  else {
    let best = -Infinity;
    for (let dj = -1; dj <= 1; dj++) {
      const jj = j + dj; if (jj < 0 || jj >= NY) continue;
      for (let di = -1; di <= 1; di++) {
        const ii = i + di; if (ii < 0 || ii >= NX) continue;
        const n = jj * NX + ii;
        if (deepest[n] > 0.02) { const s = GR[n] + deepest[n]; if (s > best) best = s; }
      }
    }
    v = best === -Infinity ? -PEAK : off && best <= GR[c] ? Math.max(-PEAK, best - GR[c] - off) : -Math.min(PEAK, Math.max(0.02, GR[c] - best));
  }
  return Math.round(128 + v / PEAK * 127);
}
let marks = new Int32Array(0), stamp = new Int32Array(0), stampN = 0;
// A normal day (sim.dry, "See it dry"): ground dry, no mud, no tide line, no rain on it. The wet ground's own state
// (when each cell was last wet, the deepest water) is left as it was, so the next update after letting go writes
// the texture the flood had; the rain's wetness is kept aside and put back.
function dryWet() {
  const d = wetTexture().image.data;
  for (let o = 0; o < d.length; o += 4) { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 1; }   // A 1: 0.4 m under the edge of any water
  pkUsed.fill(-1);                                  // the tide line's channel is written whole again after
  wetTex.needsUpdate = true;
}
// The rain's wetness, every frame (rain.js), dt the frame's seconds: wet through over ten simulated minutes of 10 mm/h or more, dry
// over two hours once it stops; after a jump in time, and when the weather switch turns on or off, from the record's last hours. On
// its own, not with the water: the record is only known once the loading stage has gone, and a page opened paused in the middle of
// a downpour never drew another frame of water, so its streets stayed dry.
let rainT = NaN, soaked = 0;
export function updateRainWet(dt) {
  const t = S.time, jump = !(t > rainT - 1 && t - rainT < JUMP), rain = Math.min(1, drawnRain() / 10);
  if (jump || drawn.on !== wxOn) soaked = rainWetAt(t) ?? (rain > 0 ? 1 : 0);
  else if (!sim.dry) soaked = Math.min(1, Math.max(0, rain > 0 ? soaked + (t - rainT) / 600 * rain : soaked - (t - rainT) / 7200));
  rainT = t; wxOn = drawn.on;
  const to = sim.dry ? 0 : soaked;
  uRainWet.value = Math.abs(to - uRainWet.value) < 0.004 ? to : uRainWet.value + (to - uRainWet.value) * (1 - Math.exp(-dt / 0.4));
}
function updateWet() {
  if (sim.dry) { dryWet(); return; }
  const { NX, NY, h } = S, n = NX * NY, t = S.time, d = wetTexture().image.data;
  if (lastWet.length !== n) {
    lastWet = new Float32Array(n).fill(-1e9); deepest = new Float32Array(n); pkUsed = new Float32Array(n).fill(-1);
    marks = new Int32Array(n); stamp = new Int32Array(n); wetT = NaN;
  }
  const back = t < wetT - 1, jump = back || !(Math.abs(t - wetT) < JUMP);
  if (back) { lastWet.fill(-1e9); deepest.fill(0); }
  const rp = sim.recording ? sim.recordedPeak() : null;
  if (rp && rp.length === n) deepest.set(rp);
  const guess = jump ? dryGuess(t) : null;
  let nm = 0;
  for (let c = 0; c < n; c++) {
    const hc = h[c];
    if (!(hc > 0) && deepest[c] === 0 && pkUsed[c] === 0 && lastWet[c] === -1e9) continue;       // never reached: written once, the same ever after
    if (hc > deepest[c]) deepest[c] = hc;
    if (hc > 0.01) lastWet[c] = t;
    else if (jump && deepest[c] > 0.03 && lastWet[c] < t - JUMP) lastWet[c] = Math.max(lastWet[c], guess?.(c) ?? t - JUMP);
    const x = Math.min(1, Math.max(0, (t - lastWet[c]) / DRY));
    d[c * 4] = 255 * (1 - x) * (1 - x) + 0.5;                              // (whole numbers by the array: rounding calls were half of this loop)
    d[c * 4 + 1] = 255 * Math.min(1, Math.max(0, (deepest[c] - 0.05) / 0.55)) + 0.5;
    d[c * 4 + 2] = 255 * Math.min(1, Math.max(0, (t - lastWet[c]) / MUD)) + 0.5;
    if (Math.abs(deepest[c] - pkUsed[c]) > 0.003) { pkUsed[c] = deepest[c]; marks[nm++] = c; }
  }
  // The tide line's channel, again round the cells whose deepest water changed.
  if (nm > n / 4) for (let c = 0; c < n; c++) d[c * 4 + 3] = peakByte(c);
  else if (nm) {
    if (++stampN > 2e9) { stamp.fill(0); stampN = 1; }
    for (let k = 0; k < nm; k++) {
      const c = marks[k], i = c % NX, j = (c - i) / NX;
      for (let jj = Math.max(0, j - 1); jj <= Math.min(NY - 1, j + 1); jj++) for (let ii = Math.max(0, i - 1); ii <= Math.min(NX - 1, i + 1); ii++) {
        const q = jj * NX + ii;
        if (stamp[q] !== stampN) { stamp[q] = stampN; d[q * 4 + 3] = peakByte(q); }
      }
    }
  }
  wetT = t;
  wetTex.needsUpdate = true;
}

// The ground as drawn (layout.js's groundCell) for every cell, filled once per water update: calling it per cell
// returned a boxed number each time, about 0.7 MB of garbage an update while a flood plays.
let GR = new Float64Array(0);
export const fieldGround = c => GR[c];              // cell c's ground (m) as the water is drawn over it
function fillGround(n) {
  if (GR.length !== n) GR = new Float64Array(n);
  const { z, kind } = S;
  for (let c = 0; c < n; c++) { const k = kind[c]; GR[c] = k === KIND.ROOF ? z[c] - HOUSE_H : k === KIND.BUILDING ? z[c] - WALL : z[c]; }
}

// The drawn depth at a point (m, negative where dry), as the shaders have it: for the walker's feet.
export const drawnDepthAt = (x, z) => (fieldTex ? sampleCells(x, z, c => fieldTex.image.data[c * 4 + 1]) : 0);

// How far the drawn surface stands over the height `y` at a point (m, vex 1), from the wet cells round it alone, and no more than the deepest of
// them: beside a wall one of the four is dry, and the depth averaged over all four came out a metre short of the water that is drawn there
// (the walker's eyes were under it, and the street looked dry).
export function surfaceOver(x, z, y) {
  if (!fieldTex) return 0;
  const d = fieldTex.image.data; let e = 0, deep = 0;
  const w = sampleCells(x, z, c => (d[c * 4 + 1] > 0 ? 1 : 0)); if (w < 0.25) return 0;
  sampleCells(x, z, c => { if (d[c * 4 + 1] > deep) deep = d[c * 4 + 1]; return 0; });
  e = sampleCells(x, z, c => (d[c * 4 + 1] > 0 ? d[c * 4] : 0)) / w;
  return Math.max(0, Math.min(deep, e - y));
}

// Where a footpath is drawn evened out (layout.js), the depth here is from the drawn ground up to the water, so the drawn water meets the
// drawn footpath; the water's level is the model's as ever, and so is every figure read from S.
// The cells behind a tunnel's front (world/ledges.js), where the drawn ground is the tunnel's floor and not the hill: hidden water goes under that.
let fronts = { of: null, cells: [] };
function insideFronts(n) {
  if (fronts.of === ledges.mouths && fronts.n === n) return fronts.cells;
  const cells = []; if (S.scene === "cbd") for (const m of ledges.mouths) { const i0 = Math.floor(m.x / S.DX), j0 = Math.floor(m.y / S.DX); for (let j = j0 - 5; j <= j0 + 5; j++) for (let i = i0 - 5; i <= i0 + 5; i++) {
    if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) continue; const x = (i + 0.5) * S.DX - m.x, y = (j + 0.5) * S.DX - m.y, u = x * m.d[0] + y * m.d[1]; if (u > -4 && u < 16 && Math.abs(y * m.d[0] - x * m.d[1]) < m.o + 5) cells.push([j * S.NX + i, m.f]); } }
  return (fronts = { of: ledges.mouths, n, cells }).cells;
}
export function updateField() {
  const ev = evenCells();
  const { NX, NY, h } = S, n = NX * NY, d = fieldTex.image.data;
  const vel = flow.vel.length === n * 2 ? flow.vel : null;
  fillGround(n);
  for (let c = 0; c < n; c++) eta[c] = h[c] > WET ? GR[c] + h[c] : DRY_ETA;
  // The highest of each cell and its two neighbours along the row; three of those, one above the other, are the highest of the nine.
  if (wide.length !== n) wide = new Float32Array(n);
  for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) {
    let v = eta[c];
    if (i && eta[c - 1] > v) v = eta[c - 1];
    if (i < NX - 1 && eta[c + 1] > v) v = eta[c + 1];
    wide[c] = v;
  }
  for (let c = 0, o = 0, last = n - NX; c < n; c++, o += 4) {
    let e = eta[c];
    if (e === DRY_ETA) {                             // dry: borrow the highest wet neighbour, else hide
      let best = wide[c];
      if (c >= NX && wide[c - NX] > best) best = wide[c - NX];
      if (c < last && wide[c + NX] > best) best = wide[c + NX];
      const gr = GR[c];
      if (best !== DRY_ETA) { e = best; d[o + 1] = ev && ev[c] && best <= gr ? Math.max(-DRY_UNDER, best - gr - ev[c]) : -Math.min(DRY_UNDER, Math.max(0.02, gr - best)); }
      else { e = gr - 1.5; d[o + 1] = -1.5; }
    } else d[o + 1] = ev ? h[c] - ev[c] : h[c];
    d[o] = e;
    d[o + 2] = vel ? vel[c * 2] : 0; d[o + 3] = vel ? vel[c * 2 + 1] : 0;
  }
  for (const [c, f] of insideFronts(n)) if (d[4 * c + 1] === -1.5) d[4 * c] = f - 1.5;
  fieldTex.needsUpdate = true;
  if (apart.on) apart.due = true; else updateWet();
}
// While a recording plays, the wet ground is worked out in the frame after the water, so no one frame carries both (main.js).
export const apart = { on: false, due: false };
export function wetDue() { if (apart.due) { apart.due = false; updateWet(); } }
