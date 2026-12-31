// What the flood carries down the streets round the walker: branches, mats of leaves and twigs, planks, bottles, now and then a
// cool box, a log or a wheelie bin (the shapes: flotsam.js; the river's own: river.js).
//   carried   at the speed and the way the model's water runs where each piece is, in real seconds, as the water's ripples are
//             drawn; the wind leans on what rides high. It turns as the water at its two ends runs differently.
//   how much  by the model's current: plenty where it runs at half a metre a second, a piece here and there where it stands
//   gathers   against walls, fences, posts, trunks, piers and cars (nearmap.js, vehicles.js) and against its own kind, held there
//             while the water presses it on
//   strands   where the water is too shallow to float it, and lies there when the water has gone
// Illustrative: the model's water carries nothing and isn't slowed by any of this; which things float where is a seeded draw.
import { S, KIND } from "../sim/solver.js";
import { W, rng, cellAt, inTile, slopeAt, STEEP } from "../world/layout.js";
import { standAt } from "../world/kerb.js";
import { vehicles } from "../world/vehicles.js";
import { SHAPES } from "../world/carbody.js";
import { windNow } from "../world/wind.js";
import { quality, camera } from "../render/engine.js";
import { fieldTex, wetTex } from "./field.js";
import { riverFlow } from "./river.js";
import { updateNearmap, nearest, hit, FAR } from "./nearmap.js";
import { KINDS, KIND_OF, NO_DEBRIS, put, tintsOf } from "./flotsam.js";

// kind, how many (computer, phone), sizes (1: as built)
const STOCK = [["mat", 52, 15, 0.3, 1.25], ["branch", 32, 9, 0.3, 1], ["plank", 20, 5, 0.4, 1.3], ["bottle", 20, 4, 0.9, 1.1], ["box", 4, 1, 0.85, 1.05], ["bin", 2, 1, 0.98, 1], ["log", 4, 0, 0.45, 0.7]];
const JUMP = 2700, SETTLE = 50;                 // s of the flood's clock that count as a jump; s played out unseen after one
let range = 36, items = [], live = 0, share = 0, r = null, lastT = NaN, lastX = NaN, lastZ = NaN, clock = 0, unseen = 0, cars = [], carsAt = 0, turnOf = 0, wx = 0, wz = 0;

function stock() {
  const lo = quality === "low"; r = rng(40417); range = lo ? 20 : 36;
  items = STOCK.flatMap(([name, n, few, a, b]) => Array.from({ length: lo ? few : n }, () => {
    const K = KIND_OF[name], s = a + (b - a) * r() ** 1.4, t = tintsOf(name), c = t[Math.floor(r() * t.length)], k = 0.8 + r() * 0.3;
    return { k: KINDS.indexOf(name), s, half: K.len * s / 2, r: K.wid * s / 2, body: Math.sqrt(K.len * K.wid) * s * 0.45, draft: K.draft * s, high: name === "bin" || name === "box" ? 1 : name === "bottle" ? 0.8 : 0.3,
      c: c.map(v => v * k), ph: r() * 6.283, curl: (r() - 0.5) * 0.24, on: false, held: false, aground: false,
      // (numbers with a fraction from the start, so the engine keeps them unboxed)
      x: 0.5, z: 0.5, y: 0.5, a: r() * 6.283, vx: 0.5, vz: 0.5, w: 0.5, g: 0.5, gx: 1e9, gz: 0.5, up: 0.5, tip: 0.5 };
  }));
  for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
}

// The water at world x, z: its surface, the depth and the current (m/s), between the model's cells as the surface is drawn.
const at = { y: 0, h: 0, u: 0, v: 0 };
function water(x, z) {
  const d = fieldTex.image.data, gi = x / S.DX + (S.NX - 1) / 2, gj = z / S.DX + (S.NY - 1) / 2;
  const i = Math.min(S.NX - 2, Math.max(0, Math.floor(gi))), j = Math.min(S.NY - 2, Math.max(0, Math.floor(gj))), f = Math.min(1, Math.max(0, gi - i)), g = Math.min(1, Math.max(0, gj - j));
  const o = (j * S.NX + i) * 4, q = o + S.NX * 4, a = (1 - f) * (1 - g), b = f * (1 - g), c = (1 - f) * g, e = f * g;
  at.y = d[o] * a + d[o + 4] * b + d[q] * c + d[q + 4] * e; at.h = d[o + 1] * a + d[o + 5] * b + d[q + 1] * c + d[q + 5] * e;
  at.u = d[o + 2] * a + d[o + 6] * b + d[q + 2] * c + d[q + 6] * e; at.v = d[o + 3] * a + d[o + 7] * b + d[q + 3] * c + d[q + 7] * e;
}
const ease = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- which are out, and where ----------
// How likely a piece is at a place: by the current; on ground the water has left, a few, more along walls.
function odds(x, z) {
  const c = cellAt(x, z); if (c < 0 || S.kind[c] === KIND.CHANNEL || !inTile(x, z, 6)) return 0;
  const d = nearest(x, z); if (d < 0.35) return 0;
  water(x, z);
  if (at.h > 0.08) return 0.07 + 0.93 * ease(0.02, 0.4, Math.hypot(at.u, at.v));
  const was = wetTex?.image.data[c * 4 + 1] ?? 0;                // how deep it has been (field.js): 255 at 0.6 m
  return at.h < 0 && was > 40 && slopeAt(x, z) < STEEP ? (d < 1.1 ? 0.4 : 0.05) : 0;   // (none is left lying on a steep bank)
}
// Close enough, and before you: nothing comes or goes there while you look.
function seen(x, z) { const dx = x - camera.position.x, dz = z - camera.position.z, e = camera.matrixWorld.elements; return dx * dx + dz * dz < (range * 0.6) ** 2 && -(dx * e[8] + dz * e[10]) > -3; }
function tryOne(anywhere) {
  const a = r() * 6.283, q = Math.sqrt(r()) * range, x = wx + Math.cos(a) * q, z = wz + Math.sin(a) * q, p = odds(x, z);
  share += (p - share) * 0.012;
  if (live >= Math.min(1, share * 2.4) * items.length || r() > p) return;
  if (!anywhere && seen(x, z)) return;
  for (let n = 0; n < items.length; n++) {
    turnOf = (turnOf + 1) % items.length; const it = items[turnOf]; if (it.on) continue;
    nearest(x, z); if (hit.d < it.r + 0.05) return;
    it.on = true; it.x = x; it.z = z; it.a = r() * 6.283; it.vx = at.u; it.vz = at.v; it.w = 0; it.gx = 1e9; it.up = anywhere ? 1 : 0.01; it.held = false; it.aground = false; it.tip = 0; ground(it); it.y = NaN;
    live++; return;
  }
}
// The ground under a piece as it is walked on (the kerb's step too), again once it has moved a hand's breadth.
function ground(it) { if (Math.abs(it.x - it.gx) + Math.abs(it.z - it.gz) > 0.15) { it.gx = it.x; it.gz = it.z; it.g = standAt(it.x, it.z) / W.vex; it.steep = slopeAt(it.x, it.z) > STEEP; } }

// ---------- moving ----------
// Off a parked car's body: how far its side is from x, z (as `hit`).
function carNear(x, z) {
  hit.d = FAR;
  for (const c of cars) {
    const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz > c.far) continue;
    const a = dx * c.fx + dz * c.fz, b = dx * -c.fz + dz * c.fx, ea = Math.abs(a) - c.L, eb = Math.abs(b) - c.B, sa = Math.sign(a) || 1, sb = Math.sign(b) || 1;
    let d, ga, gb;
    if (ea > 0 && eb > 0) { d = Math.hypot(ea, eb); ga = sa * ea / d; gb = sb * eb / d; } else if (ea > eb) { d = ea; ga = sa; gb = 0; } else { d = eb; ga = 0; gb = sb; }
    if (d < hit.d) { hit.d = d; hit.x = ga * c.fx - gb * c.fz; hit.z = ga * c.fz + gb * c.fx; }
  }
  return hit.d;
}
let pressed = 0;
// Keep one point of a piece (e along it from its middle) off what `hit` says is near: moved out, and turned by it.
function off(it, e, ca, sa, room) {
  const over = room - hit.d; if (over <= 0) return;
  const k = Math.min(over, 0.25) * 0.7, turn = e * (ca * hit.z - sa * hit.x);
  it.x += hit.x * k; it.z += hit.z * k; it.a -= turn / (it.half * it.half + 0.05) * k * 0.8;
  const into = it.vx * hit.x + it.vz * hit.z; if (into < 0) { it.vx -= into * hit.x; it.vz -= into * hit.z; }
  pressed++;
}
const wind = { x: 0, z: 0 };
function move(it, dt, me) {
  ground(it); water(it.x, it.z);
  const deep = at.y - it.g, y0 = at.y;
  it.aground = !(at.h > -0.05 && deep > it.draft * (it.aground ? 1.25 : 0.95));
  if (it.aground) { it.vx = it.vz = it.w = 0; it.held = true; return; }
  const c = cellAt(it.x, it.z);
  let u = at.u, v = at.v;
  if (c >= 0 && S.kind[c] === KIND.CHANNEL) { const f = riverFlow(it.x, it.z); u = f[0]; v = f[1]; }   // out in the river: its drawn current
  const ca = Math.cos(it.a), sa = -Math.sin(it.a);               // which way it lies, x and z
  // Its two ends in different water turn it.
  water(it.x + ca * it.half, it.z + sa * it.half); const u1 = at.u, v1 = at.v;
  water(it.x - ca * it.half, it.z - sa * it.half);
  const shear = -((v1 - at.v) * ca - (u1 - at.u) * sa) / (2 * it.half), sp = Math.hypot(u, v);
  const sway = Math.sin(clock * 0.23 + it.ph) * 0.1 * sp, k = 1 - Math.exp(-dt * 1.6);
  it.vx += (u - v * sway / (sp + 0.01) + wind.x * it.high - it.vx) * k; it.vz += (v + u * sway / (sp + 0.01) + wind.z * it.high - it.vz) * k;
  it.w += (shear + it.curl * Math.min(1, sp * 2.5 + 0.08) - it.w) * k;
  if (it.held) { it.w *= 1 - k; const drag = Math.exp(-dt * 2.5); it.vx *= drag; it.vz *= drag; }   // against something: rubbing along it
  it.x += it.vx * dt; it.z += it.vz * dt; it.a += it.w * dt;
  pressed = 0;
  const e = it.half * 0.92 - it.r * 0.5, long = e > 0.12;
  for (let q = long ? -1 : 0; q <= 1; q += long ? 1 : 2) {
    const px = it.x + ca * e * q, pz = it.z + sa * e * q;
    if (nearest(px, pz) < it.r + 0.02) off(it, e * q, ca, sa, it.r + 0.02);
    if (cars.length && carNear(px, pz) < it.r + 0.02) off(it, e * q, ca, sa, it.r + 0.02);
  }
  // The walker's legs push it aside.
  if (me) {
    const dx = it.x - me.x, dz = it.z - me.z, reach = it.half + 0.4;
    if (dx * dx + dz * dz < reach * reach) {
      const s = Math.max(-it.half, Math.min(it.half, -(dx * ca + dz * sa))), ex = dx + ca * s, ez = dz + sa * s, D = Math.hypot(ex, ez) || 0.01;
      hit.d = D; hit.x = ex / D; hit.z = ez / D; off(it, s, ca, sa, it.r + 0.3);
    }
  }
  it.held = pressed > 0;
}
// Pieces keep off each other, so they pile up side by side.
function apart() {
  for (let i = 0; i < items.length; i++) {
    const a = items[i]; if (!a.on || a.aground) continue;
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]; if (!b.on || b.aground) continue;
      const dx = b.x - a.x, dz = b.z - a.z, R = a.body + b.body; if (dx > R || dx < -R || dz > R || dz < -R) continue;
      const D = Math.sqrt(dx * dx + dz * dz); if (D >= R || D < 1e-4) continue;
      const k = (R - D) * 0.12 / D, w = b.body / R; a.x -= dx * k * w; a.z -= dz * k * w; b.x += dx * k * (1 - w); b.z += dz * k * (1 - w);
    }
  }
}
function tick(dt, me, anywhere) {
  clock += dt;
  for (const it of items) {
    if (!it.on) continue;
    move(it, dt, me);
    if (it.up < 1) it.up = Math.min(1, it.up + dt / 0.7);
    const dx = it.x - wx, dz = it.z - wz;
    // (One afloat is taken up again now and then, out of sight, or the current would sweep them all to the downstream side of you.)
    if (dx * dx + dz * dz > (range + 4) ** 2 || !inTile(it.x, it.z, 3) || nearest(it.x, it.z) < -0.4 || ((!it.held || (it.aground && it.steep)) && r() < dt / (it.aground ? 2 : 22) && (anywhere || !seen(it.x, it.z)))) { it.on = false; live--; }
  }
  apart();
  for (let q = 0; q < (anywhere ? 6 : 4); q++) tryOne(anywhere);
}

// Each frame on foot (w: walk.js's walker, else null), between flotsam's begin and end. dt: real seconds.
export function updateDrift(dt, w) {
  if (NO_DEBRIS || !w || !fieldTex) { if (live) for (const it of items) it.on = false; live = 0; lastX = NaN; return; }
  if (!items.length) stock();
  wx = w.x; wz = w.z;
  const jump = !(Math.hypot(wx - lastX, wz - lastZ) < 14) || !(S.time - lastT > -60 && S.time - lastT < JUMP);
  lastX = wx; lastZ = wz; lastT = S.time;
  if (!updateNearmap(wx, wz)) { if (jump) unseen = SETTLE; return; }
  if (jump || unseen === SETTLE) {
    // Somewhere else, or another hour: all laid out afresh and played on a while unseen, so it has already gathered where it would.
    for (const it of items) it.on = false;
    live = 0; share = 0; unseen = SETTLE; let s = 0;
    for (let q = 0; q < 260; q++) { const a = r() * 6.283, m = Math.sqrt(r()) * range; s += odds(wx + Math.cos(a) * m, wz + Math.sin(a) * m); }
    share = s / 260;
    for (let q = 0; q < 900; q++) tryOne(true);
    unseen -= 0.001;
  }
  carsAt -= dt;
  if (carsAt < 0 || jump) {
    carsAt = 0.4; cars = [];
    for (const c of vehicles()) if (c.state !== 1 && !c.move && Math.hypot(c.x - wx, c.z - wz) < range + 6) { const s = SHAPES[c.shape]; if (s) cars.push({ x: c.x, z: c.z, fx: Math.sin(c.h), fz: Math.cos(c.h), L: s.L / 2, B: s.W / 2, far: (s.L / 2 + 3) ** 2 }); }
  }
  // (A light breeze moves what rides high a few centimetres a second; blowing from `dir`, as wind.js has it.)
  const a = windNow.dir * Math.PI / 180, k = 0.012 * windNow.speed; wind.x = -Math.sin(a) * k; wind.z = Math.cos(a) * k;
  if (unseen > 0) { const t = performance.now(); while (unseen > 0 && performance.now() - t < 1.5) { tick(0.2, null, true); unseen -= 0.2; } if (unseen > 0) return; }
  tick(Math.min(dt, 0.05), w.flying ? null : w, false);
  const settle = 1 - Math.exp(-dt * 9);
  for (const it of items) {
    if (!it.on) continue;
    water(it.x, it.z);
    const lively = Math.min(1, Math.hypot(it.vx, it.vz) * 2 + 0.25);
    let y, roll = 0, pitch = 0;
    if (it.aground) {
      y = it.g + it.draft * 0.9;
      if (!it.tip) { const ca = Math.cos(it.a) * it.half, sa = -Math.sin(it.a) * it.half; it.tip = Math.atan2(standAt(it.x + ca, it.z + sa) - standAt(it.x - ca, it.z - sa), 2 * it.half) || 1e-4; }
      pitch = it.tip;
    } else { it.tip = 0; y = at.y + Math.sin(clock * 1.3 + it.ph) * 0.006 * lively; roll = Math.sin(clock * 1.05 + it.ph * 2) * 0.035 * lively; pitch = Math.sin(clock * 0.8 + it.ph * 3) * 0.02 * lively; }
    it.y = it.y === it.y ? it.y + (y - it.y) * settle : y;
    put(it.k, it.x, it.y * W.vex, it.z, it.a, roll, pitch, it.s * it.up, it.c);
  }
}
// For console checks.
export const driftState = () => ({ live, share: +share.toFixed(3), held: items.filter(i => i.on && i.held && !i.aground).length, aground: items.filter(i => i.on && i.aground).length, cars: cars.length, items: items.filter(i => i.on).map(i => [KINDS[i.k], +i.x.toFixed(1), +i.z.toFixed(1), +Math.hypot(i.vx, i.vz).toFixed(2), i.aground ? "aground" : i.held ? "held" : ""]) });
