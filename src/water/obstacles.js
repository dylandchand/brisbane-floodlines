// Where a current meets something standing in it. The model's 5 m cells know the current in a street but not the posts, trunks
// and piers in its way, so water ran through them as if they weren't there. Here each one within about 25 m of the walker that
// stands in moving water goes in a short list (where, how wide, how fast the water runs at it), a small texture names the two that
// matter most at each spot, and the walk water's shader draws what a current does there (pushNode):
//   ahead    the water banks up by v²/2g (1.3 cm at 0.5 m/s, 5 cm at 1 m/s) with a few short standing ripples in front of it
//   sides    two low ridges trailing back in a V
//   behind   a swaying, broken wake, with foam once the water runs at about 0.3 m/s
// Along building walls, fences and garden walls, and over kerbs lying shallow, the same texture says how near they are and how hard
// the current a few metres off runs at them or by them: how much foam lies there (surface.js draws it).
// The speed and direction are the model's own; the shapes are drawn by rule, not modelled. Where the water stands still, nothing.
// Trunks, posts and bollards, piers on land (the named bridges' own too), cars that have come to rest (at their nose and tail, or
// along their side when they lie across the current), and people wading, you too, by the water's speed past their legs.
import * as THREE from "three/webgpu";
import { textureLoad, uniform, uniformArray, int, ivec2, vec2, vec4, select, Fn, If, Loop, length, dot, exp, sin, cos, abs, floor, max, mix, sign, smoothstep, step, time } from "three/tsl";
import { S } from "../sim/solver.js";
import { fieldTex } from "./field.js";
import { updateNearmap, nearest, nearCorner, hit } from "./nearmap.js";
import { kerbAt, raiseAt } from "../world/kerb.js";
import { solidsNear } from "../camera/solids.js";
import { landPiers } from "../world/bridges.js";
import { handPiers } from "../world/signature/piers.js";
import { handPosts } from "../world/mainwalk/index.js";
import { obstacles } from "../world/props.js";
import { vehicles } from "../world/vehicles.js";
import { SHAPES } from "../world/carbody.js";
import { peopleList } from "../world/people.js";
import { quality } from "../render/engine.js";

const SPAN = 51.2, SLOW = 0.12, MOST = 120;                   // currents under SLOW m/s leave no mark; things in the list at most
let N = 256, RES = SPAN / N, data = null, best = null;        // 20 cm texels (phones 40), set once the device is known
const things = Array.from({ length: MOST + 1 }, () => new THREE.Vector4());   // x, z, half width, speed; the first is nobody
const uAt = uniform(new THREE.Vector2(1e6, 1e6));             // the square's corner, world x and z
let tex = null, near = [], piers = [], cx = Infinity, cz = Infinity, clock = 0, drawn = false, foamed = false, nearTurn = 0;
export let standing = [];                                     // what stands in a current now: { x, z, r, v, ux, uz, y }, for the spray (wake.js)

function map() {
  if (tex) return tex;
  if (quality === "low") { N = 128; RES = SPAN / N; }
  // R, G the two things (their numbers in the list); B how far a wall or a kerb is, 0 … EDGE m; A how much foam lies along it.
  data = new Uint8Array(N * N * 4); best = new Float32Array(N * N * 2); edgeB = new Uint8Array(N * N).fill(255); edgeBNext = new Uint8Array(N * N);
  tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
  return tex;
}

// What a current of `v` m/s along `dir` (unit) does at an offset `off` from the middle of a round thing `rad` wide standing in it (m):
// vec4(slope x, slope z, foam 0–1, broken water 0–1). A function of the shader's own, so its text is there once (it can't read the clock itself: `beat`).
const around = Fn(([off, rad, v, dir, beat]) => {
  const d = off.toVar(), r = rad.max(0.05).toVar(), D = length(d).max(0.02).toVar(), away = d.div(D).toVar();
  const across = vec2(dir.y.negate(), dir.x), x = dot(d, dir).toVar(), y = dot(d, across).toVar(), e = max(D.sub(r), 0).toVar();
  const on = smoothstep(SLOW, SLOW * 2.5, v), ahead = x.negate().div(D).clamp(0, 1).toVar(), w = r.mul(0.5).add(0.1);
  const bank = exp(e.div(w).negate()).mul(ahead).mul(v.mul(v).mul(0.051).div(w).min(0.3));
  const ripple = cos(e.mul(2 * Math.PI).div(max(0.12, v.mul(v).mul(0.64)))).mul(exp(e.div(v.mul(0.6).add(0.15)).negate())).mul(ahead).mul(v.mul(0.3));
  const back = max(x, 0).toVar(), arm = abs(y).sub(r).sub(back.mul(0.34)).div(back.mul(0.03).add(0.12)).toVar();
  const ridge = arm.mul(exp(arm.mul(arm).negate())).mul(exp(back.div(v.mul(4).add(0.8)).negate())).mul(step(r.negate(), x)).mul(v.mul(0.4));
  // (Its beat goes by the thing's width alone: by the speed too, the wake jumped sideways each time the replay's current changed.)
  const sway = sin(back.mul(0.9).sub(beat).div(r.add(0.1))).mul(r).mul(0.5).mul(smoothstep(0, 3, back.div(r)));
  const wake = smoothstep(0.35, 1.15, abs(y.sub(sway)).div(r.add(back.mul(0.09)).add(0.03))).oneMinus().mul(step(0, x)).mul(exp(back.div(r.mul(8).add(v.mul(4))).negate()));
  const L = r.mul(14).add(v.mul(6)).add(1), reach = smoothstep(L.mul(0.5), L.mul(0.95), x).oneMinus();   // (gone before the square stamp() fills ends)
  const collar = exp(e.div(0.1).negate()).mul(ahead.mul(0.7).add(0.3));
  return vec4(away.mul(bank.add(ripple)).add(across.mul(sign(y)).mul(ridge)), max(wake.mul(0.8), collar.mul(0.4)).mul(smoothstep(0.15, 0.5, v)), wake).mul(on).mul(reach);
}).setLayout({ name: "around", type: "vec4", inputs: [{ name: "off", type: "vec2" }, { name: "rad", type: "float" }, { name: "v", type: "float" }, { name: "dir", type: "vec2" }, { name: "beat", type: "float" }] });

// People wading, you among them: up to LEGS of them near the walker, each as [x, z, half width (0: nobody), speed of the water past
// them] and [its direction x, z]. It is their own step through the water as much as the current, so it moves with them each frame.
const LEGS = 5, legs = Array.from({ length: LEGS }, () => ({ at: new THREE.Vector4(), dir: new THREE.Vector4(1, 0, 0, 0), u: 0, v: 0, x: 0, z: 0, who: null }));
const legsAt = uniformArray(legs.map(l => l.at), "vec4"), legsDir = uniformArray(legs.map(l => l.dir), "vec4"), uLegs = uniform(0);

// TSL, at world xz `p` with the drawn flow's unit direction `dir`: `around` for the two things that matter most there, and for
// whoever wades by. (With one thing a texel, two wakes that met were cut along the texels' edges, in steps.)
export function pushNode(p, dir) {
  const near = map(), u = p.sub(uAt).div(RES).sub(0.5).toVar(), i0 = floor(u).toVar(), f = u.sub(i0), ld = (a, b) => textureLoad(near, ivec2(i0.add(vec2(a, b)).clamp(0, N - 1))).toVar();
  const t00 = ld(0, 0), t10 = ld(1, 0), t01 = ld(0, 1), t11 = ld(1, 1);
  const who = select(f.y.lessThan(0.5), select(f.x.lessThan(0.5), t00.xy, t10.xy), select(f.x.lessThan(0.5), t01.xy, t11.xy)).mul(255).round().toVar(), list = uniformArray(things, "vec4");
  const edge = mix(mix(t00.zw, t10.zw, f.x), mix(t01.zw, t11.zw, f.x), f.y).toVar();
  return Fn(() => {
    const out = vec4(0).toVar(), beat = time.mul(0.36).toVar();
    const add = o => out.assign(vec4(out.xy.add(o.xy), max(out.zw, o.zw)));
    Loop(2, ({ i }) => {
      const n = select(i.equal(0), who.x, who.y).toVar();
      If(n.greaterThan(0.5), () => { const o = list.element(int(n)).toVar(); add(around(p.sub(o.xy), o.z, o.w, dir, beat).toVar()); });
    });
    If(uLegs.greaterThan(0.5), () => {
      Loop(LEGS, ({ i }) => {
        const l = legsAt.element(i).toVar(), d = p.sub(l.xy).toVar();
        If(l.z.greaterThan(0.01).and(dot(d, d).lessThan(64)), () => { add(around(d, l.z, l.w, legsDir.element(i).xy, beat).toVar()); });
      });
    });
    out.z.assign(max(out.z, edge.y.mul(smoothstep(edge.y.mul(0.1), edge.y.mul(0.6).add(0.12), edge.x.mul(EDGE)).oneMinus())));
    return out;
  })();
}

const flowAt = (x, z) => {
  const d = fieldTex.image.data, i = Math.round(x / S.DX + (S.NX - 1) / 2), j = Math.round(z / S.DX + (S.NY - 1) / 2);
  if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) return null;
  const o = (j * S.NX + i) * 4;
  return d[o + 1] > 0.05 ? [d[o + 2], d[o + 3], d[o]] : null;
};
// A named bridge's pier, by its outline (flat [x, z, …]): anything from a slim column to a wall 18 m long.
const outline = r => {
  const n = r.length / 2, p = { x: 0, z: 0, r, far: 0 };
  for (let k = 0; k < n; k++) { p.x += r[2 * k] / n; p.z += r[2 * k + 1] / n; }
  for (let k = 0; k < n; k++) p.far = Math.max(p.far, Math.hypot(r[2 * k] - p.x, r[2 * k + 1] - p.z));
  return p;
};
// As the current meets it: round things (what the shader draws) at its nose and its tail, as wide as it stands across the flow,
// a wide face as several side by side.
const WIDE = 1.2;
function faces({ x, z, r }) {
  const f = flowAt(x, z), v = f ? Math.hypot(f[0], f[1]) : 0; if (v < SLOW) return [];
  const ux = f[0] / v, uz = f[1] / v; let s0 = 0, s1 = 0, n0 = 0, n1 = 0;
  for (let k = 0; k < r.length; k += 2) { const dx = r[k] - x, dz = r[k + 1] - z, s = dx * ux + dz * uz, n = dz * ux - dx * uz; s0 = Math.min(s0, s); s1 = Math.max(s1, s); n0 = Math.min(n0, n); n1 = Math.max(n1, n); }
  const w = (n1 - n0) / 2, R = Math.min(w, WIDE), many = Math.max(1, Math.round(w / R)), ends = s1 - s0 > 3 * R ? [s0 + R, s1 - R] : [(s0 + s1) / 2], out = [];
  for (const s of ends) for (let i = 0; i < many; i++) { const n = many > 1 ? n0 + R + (n1 - n0 - 2 * R) * i / (many - 1) : (n0 + n1) / 2; out.push([x + ux * s - uz * n, z + uz * s + ux * n, R]); }
  return out;
}
// A car's body as such an outline, drawn in a little at its corners, which are round.
function body(c) {
  const s = SHAPES[c.shape], a = s.L / 2 - 0.12, b = s.W / 2, fx = Math.sin(c.h), fz = Math.cos(c.h), p = (u, v) => [c.x + fx * u - fz * v, c.z + fz * u + fx * v];
  return { x: c.x, z: c.z, r: [...p(a, b * 0.8), ...p(a, -b * 0.8), ...p(-a, -b * 0.8), ...p(-a, b * 0.8), ...p(0, b), ...p(0, -b)] };
}
// ---------- walls and kerbs ----------
// Worked out for the square round a place a slice a frame (`survey`), and taken up when done: per texel within EDGE of one, where the
// current there is asked for (a few metres off it) and which way it faces; a kerb's row is told by facing no way. Then twice a
// second how much foam lies there, by that current: most where it runs straight at a wall, less along it, least behind.
const EDGE = 0.8;
let edgeB = null, edgeBNext = null, rows = null, rowsNext = [], job = null;
function* survey(X, Z) {
  rowsNext = []; edgeBNext.fill(255);
  for (let b = 1; b < N - 1; b++) {
    for (let a = 1; a < N - 1; a++) {
      const x = X + (a + 0.5) * RES, z = Z + (b + 0.5) * RES, k = b * N + a, d = nearest(x, z, true);
      if (d < EDGE && d > -0.4) { edgeBNext[k] = Math.max(0, d) / EDGE * 255; rowsNext.push(k, x + hit.x * (3 - d), z + hit.z * (3 - d), hit.x, hit.z); continue; }
      const q = kerbAt(x, z); if (q != null && Math.abs(q) < 0.6 && raiseAt(x, z) > (q > 0.15 ? 0.05 : -1)) { edgeBNext[k] = Math.abs(q) / EDGE * 255; rowsNext.push(k, x, z, 0, 0); }
    }
    if (b % 6 === 0) yield;
  }
}
const ease = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function lines() {
  for (let k = 0; k < N * N; k++) { data[k * 4 + 2] = edgeB[k]; data[k * 4 + 3] = 0; }
  if (!rows) return false;
  let any = false; const d = fieldTex.image.data;
  for (let q = 0; q < rows.length; q += 5) {
    const i = Math.round(rows[q + 1] / S.DX + (S.NX - 1) / 2), j = Math.round(rows[q + 2] / S.DX + (S.NY - 1) / 2);
    if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) continue;
    const o = (j * S.NX + i) * 4, h = d[o + 1]; if (h < 0.05) continue;
    const u = d[o + 2], v = d[o + 3], s = Math.sqrt(u * u + v * v); if (s < SLOW) continue;
    const gx = rows[q + 3], gz = rows[q + 4], into = -(u * gx + v * gz) / s;
    const k = gx || gz ? ease(SLOW, 0.6, s) * (0.75 + (into > 0 ? 0.25 : 0.55) * into) : ease(0.18, 0.7, s) * (1 - ease(0.2, 0.42, h)) * 0.8;   // (a kerb shows only while little water lies over it)
    if (k > 0.02) { data[rows[q] * 4 + 3] = k * 255; any = true; }
  }
  return any;
}
function stamp() {
  if (drawn) { for (let k = 0; k < N * N; k++) data[k * 4] = data[k * 4 + 1] = 0; best.fill(0); }
  const x0 = uAt.value.x, z0 = uAt.value.y, was = drawn;
  standing = []; drawn = false;
  const cars = vehicles().filter(c => c.state !== 1 && !c.move && SHAPES[c.shape] && Math.hypot(c.x - cx, c.z - cz) < SPAN / 2).map(body);
  let n = 0;
  for (const [x, z, r] of near.concat(piers.flatMap(faces), cars.flatMap(faces))) {
    const f = flowAt(x, z); if (!f) continue;
    const v = Math.min(2.5, Math.hypot(f[0], f[1])); if (v < SLOW || n >= MOST) continue;
    const ux = f[0] / v, uz = f[1] / v, L = r * 14 + v * 6 + 1, R = r + 2 + v;
    standing.push({ x, z, r, v, ux, uz, y: f[2] }); things[++n].set(x, z, r, v);
    const a0 = Math.max(1, Math.floor((x - x0 - L) / RES)), a1 = Math.min(N - 2, Math.ceil((x - x0 + L) / RES)), b0 = Math.max(1, Math.floor((z - z0 - L) / RES)), b1 = Math.min(N - 2, Math.ceil((z - z0 + L) / RES));
    for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
      const dx = x0 + (a + 0.5) * RES - x, dz = z0 + (b + 0.5) * RES - z, s = dx * ux + dz * uz, m = Math.abs(dz * ux - dx * uz);
      if (s < -R || m > R + Math.max(0, s) * 0.45) continue;
      const w = (s > 0 ? 1 - s / L : 1 + s / R) * (1 - m / (R + Math.max(0, s) * 0.45)) * v, k = (b * N + a) * 2, t = k * 2;
      if (w > best[k]) { best[k + 1] = best[k]; data[t + 1] = data[t]; best[k] = w; data[t] = n; drawn = true; }
      else if (w > best[k + 1]) { best[k + 1] = w; data[t + 1] = n; }
    }
  }
  const foam = lines();
  if (drawn || was || foam || foamed) map().needsUpdate = true;
  foamed = foam;
}

// Who wades: you, and whoever of the others stands in water within 18 m, each frame. A person keeps their place in the list while
// they stay, and the water's speed past them is eased, so nothing jumps as they stop and start.
function waders(me, dt) {
  const now = me.depth > 0.04 && !me.swimming ? [me] : [];
  for (const p of peopleList()) if (now.length < LEGS && p.wading && !p.gone && Math.hypot(p.x - me.x, p.z - me.z) < 18) now.push(p);
  for (const l of legs) if (l.who && !now.includes(l.who)) { l.who = null; l.at.z = 0; }
  let n = 0;
  for (const p of now) {
    let l = legs.find(l => l.who === p); const come = !l;
    if (come) { l = legs.find(l => !l.who); if (!l) continue; l.who = p; l.x = p.x; l.z = p.z; l.u = l.v = 0; }
    const dx = p.x - l.x, dz = p.z - l.z, jump = Math.hypot(dx, dz) > 1, f = flowAt(p.x, p.z), k = 1 - Math.exp(-dt * 4);
    l.u += ((f ? f[0] : 0) - (jump ? 0 : dx / dt) - l.u) * k; l.v += ((f ? f[1] : 0) - (jump ? 0 : dz / dt) - l.v) * k; l.x = p.x; l.z = p.z;
    const v = Math.hypot(l.u, l.v); l.at.set(p.x, p.z, 0.17, Math.min(1.8, v)); if (v > 0.02) l.dir.set(l.u / v, l.v / v, 0, 0);
    n++;
  }
  uLegs.value = n;
}

// Each frame: at, the walker (walk.js), or null when not walking. Written again twice a second, as the current and the cars
// change, and when the walker has gone 8 m from its middle.
export function updateObstacles(at, dt) {
  if (!at || !tex || !fieldTex) { cx = Infinity; job = null; standing = []; if (uLegs.value) { uLegs.value = 0; for (const l of legs) { l.who = null; l.at.z = 0; } } return; }
  if (dt > 0) waders(at, dt);
  clock += dt;
  // The square moves on when its walls have been worked out for the new place; until then the old one, which reaches 13 m farther, stays.
  const ready = updateNearmap(at.x, at.z), away = Math.hypot(at.x - cx, at.z - cz), far = !(away < 14);
  if (ready && (far || ((away > 8 || nearTurn !== nearCorner.turn) && !job))) {
    const x = Math.round((at.x - SPAN / 2) / RES) * RES, z = Math.round((at.z - SPAN / 2) / RES) * RES;
    nearTurn = nearCorner.turn; job = { x, z, steps: survey(x, z) };
  }
  let moved = far && !ready;
  if (job) {
    const t = performance.now();
    while (far || performance.now() - t < 0.7) if (job.steps.next().done) { [edgeB, edgeBNext] = [edgeBNext, edgeB]; rows = rowsNext; moved = true; break; }
  }
  if (!moved && clock < 0.5) return;
  clock = 0;
  if (moved) {
    const x = job ? job.x : at.x - SPAN / 2, z = job ? job.z : at.z - SPAN / 2; if (!job) { rows = null; edgeB.fill(255); }
    job = null; cx = x + SPAN / 2; cz = z + SPAN / 2; uAt.value.set(x, z);
    // How wide each is at the water: a trunk's collision radius is its waist (0.05 m + 0.0085 × its height), and it is drawn wider
    // at its flared foot. Posts are 0.12 m or less, bins 0.3; anything wider than 0.45 is a low bush, which the water runs through, but
    // for the figs (far wider, with buttresses: their roots reach 2.4 times their foot, props.js) and the hand-made buildings' columns.
    const by = (x, z) => Math.hypot(x - cx, z - cz) < SPAN / 2;
    near = solidsNear(cx, cz, SPAN / 2).filter(d => d[3] < 0.45).map(([, x, z, r]) => [x, z, r > 0.125 && r < 0.29 ? r * 1.4 : r]);
    for (const [x, z, r, roots] of obstacles) if (roots && r < 0.45 && by(x, z)) near.push([x, z, roots / 2.4 * 1.1]);
    for (const [x, z, r] of handPosts) if (r >= 0.45 && by(x, z)) near.push([x, z, r]);
    for (const [x, z, , w] of landPiers) if (by(x, z)) near.push([x, z, w / 2]);
    piers = handPiers().map(outline).filter(p => Math.hypot(p.x - cx, p.z - cz) < SPAN / 2 + p.far);
  }
  stamp();
}
