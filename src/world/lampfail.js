// Street lamps and traffic lights the flood puts out. Once water has stood half a metre up a lamp post (where the little door to its
// wiring is) the lamp is dead for the rest of the flood; near someone on foot it stutters for a couple of seconds first. A junction's
// signals all go when water stands over the ankles at any of its posts: photographs of the morning of 13 January 2011 have them dark where
// it is no deeper than that and the lamps beside them still lit. In a recording the running peak says how deep it has been, so a scrub or
// a shared link is right at once; the live model remembers its own. Drawn from the model's water by a rule: which lamps
// really failed isn't in any record used here, nor is the power being shut off by area.
//
// The lamp's light on the ground, its glint in water and its own head all come from the night light map (nightlight.js dimLamp).
import * as THREE from "three/webgpu";
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { camera, params } from "../render/engine.js";
import { uNight, openEye, dayLight } from "../render/sky.js";
import { walker } from "../camera/walk.js";
import { dimLamp, sendLamps, sendShops, lightRound } from "./nightlight.js";
import { LOOK, uLook } from "../look/block.js";
import { skyAbove, sunOn } from "../look/bounce.js";
import { groundAt } from "../world/layout.js";
import { deadSignals } from "./streetlife.js";
import { loading } from "../ui/loader.js";
import { cut, powerOffAt } from "./power.js";
import { lively } from "./livewindows.js";

const DEEP = 0.5, ANKLES = 0.15, NEAR = 140;
const DIE = [[0, 0.25], [0.09, 1], [0.5, 0.1], [0.58, 0.85], [0.7, 0], [1.05, 0.7], [1.12, 0.15], [1.2, 0.9], [1.75, 0], [2.3, 0.35], [2.36, 0]];   // s, share of its light
// A few lamps (one in twenty, always the same ones) have a bad contact: now and then the nearest of them ahead of someone on foot stutters and
// comes back. Never more than three times a second.
const TIRED = 0.05, STUTTER = [[[0, 0.3], [0.1, 1], [0.42, 0.1], [0.56, 0.8], [0.9, 0.2], [1.02, 1]], [[0, 0.15], [0.22, 1]], [[0, 0.5], [0.12, 0.05], [0.7, 0.9], [1.1, 0.3], [1.2, 1]]];
let bad = null, rest = 4, turn = 0;
const looksAt = new THREE.Vector3();
function stutter(dt) {
  if (bad) {
    if (out[bad.i]) { bad = null; return; }                                  // (the flood has put it out meanwhile)
    bad.t += dt; while (bad.k < bad.beats.length && bad.beats[bad.k][0] <= bad.t) dimLamp(bad.i, bad.beats[bad.k++][1]);
    if (bad.k >= bad.beats.length) { bad = null; rest = 4 + (turn * 0.618 % 1) * 9; }
    return;
  }
  if (!walker.active || uNight.value < 0.3 || (rest -= dt) > 0 || !lively()) return;
  camera.getWorldDirection(looksAt); let best = -1, near = 80;
  for (let i = 0; i < feet.length; i++) {
    if (feet[i] < 0 || out[i] || i * 0.7548776662 % 1 > TIRED) continue;
    const l = where(i), dx = l[0] - camera.position.x, dz = l[1] - camera.position.z, d = Math.hypot(dx, dz);
    if (d < near && dx * looksAt.x + dz * looksAt.z > d * 0.5) { near = d; best = i; }
  }
  rest = 3; turn++;
  if (best >= 0) bad = { i: best, t: 0, k: 0, beats: STUTTER[turn % STUTTER.length] };
}
let feet = [], posts = new Map(), out = new Uint8Array(0), lastT = NaN, key = null, dying = [];

const cellOf = (x, z) => { const i = Math.floor(x / S.DX + S.NX / 2), j = Math.floor(z / S.DX + S.NY / 2); return i < 1 || j < 1 || i >= S.NX - 1 || j >= S.NY - 1 ? -1 : j * S.NX + i; };
// How deep it stands at a post: its cell, or beside a wall (whose cell holds no water) the shallowest wet neighbour.
function deepAt(c, d) {
  if (d[c] > 0) return d[c];
  let m = Infinity; for (const n of [c - 1, c + 1, c - S.NX, c + S.NX]) if (d[n] > 0) m = Math.min(m, d[n]);
  return m === Infinity ? 0 : m;
}
// lamps: buildNightLight's list, of which the ones [from, to) stand on posts of their own; signals: footpath.json's.
export function buildLampFail(lamps, own, signals, origin) {
  feet = lamps.map(([x, , z], k) => own(k) ? cellOf(x, z) : -1);
  posts = new Map(); deadSignals.clear(); dying = []; bad = null; out = new Uint8Array(lamps.length); lastT = NaN;
  for (const s of signals || []) for (let k = 5; k < s.length; k += 5) {
    const g = s[k + 3], c = cellOf(s[0] - origin[0], s[1] - origin[1]); if (c < 0) continue;
    (posts.get(g) || posts.set(g, new Set()).get(g)).add(c);
  }
}
// After each water update.
export function updateLampFail() {
  if (!feet.length) return;
  const t = S.time, back = !(t >= lastT - 1), k = sim.recording || S.scene, fresh = back || k !== key || Number.isNaN(lastT); lastT = t; key = k;
  const pk = !sim.dry && sim.recording ? sim.recordedPeak() : null, use = pk && pk.length === S.h.length ? pk : S.h, keeps = use === S.h && !fresh && !sim.dry;
  for (let i = 0; i < feet.length; i++) {
    const c = feet[i]; if (c < 0) continue;
    const on = !sim.dry && (cut?.(...where(i)) || deepAt(c, use) > DEEP || (keeps && out[i])) ? 1 : 0;
    if (on === out[i]) continue;
    out[i] = on;
    const l = where(i), near = on && !fresh && walker.active && uNight.value > 0.3 && dying.length < 3 && Math.hypot(l[0] - camera.position.x, l[1] - camera.position.z) < NEAR;
    dying = dying.filter(d => d.i !== i);
    if (near) dying.push({ i, t: 0, k: 0 }); else dimLamp(i, on ? 0 : 1);
  }
  for (const [g, cells] of posts) {
    let deep = false; for (const c of cells) if (cut?.(...spot(c), true) || deepAt(c, use) > ANKLES) { deep = true; break; }
    if (sim.dry) deadSignals.delete(g); else if (deep) deadSignals.add(g); else if (!keeps) deadSignals.delete(g);
  }
}
const spot = c => [((c % S.NX) + 0.5 - S.NX / 2) * S.DX, (Math.floor(c / S.NX) + 0.5 - S.NY / 2) * S.DX], where = i => spot(feet[i]);
// Someone on foot where the flood has put the lamps out: their eyes get used to the dark. The street's own light (look/bounce.js) leaves a street
// without lamps almost black, and the night here is meant to be read. Lit streets stay as they are, and so do open places, where the dusk's own
// light reaches the ground; it takes a second or two, as eyes do.
// (Computers with the street look only: elsewhere the plain night light is on every wall. Films set their own.)
const OPEN = 1, LIT = [0.01, 0.05], SKY = [0.35, 0.7], FILMING = import.meta.env.DEV && params.has("film");
let eyes = 1, eyesTo = 1, eyesNext = 0;
const less = (v, [a, b]) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return 1 - t * t * (3 - 2 * t); };     // 1 below a, 0 above b
// By day too: a street wholly in shade, and most streets early in the morning, were near black under a bright sky (31 Dec 2026: at 6 am, when
// the walk from the menu starts, half the streets' middle tone was under 46 of 255). The light on the street ahead is worked out at a dozen
// places from the sun and the share of sky each sees, and where it is little the eye opens, up to DAY.max. A street in sun stays as it was.
// `back`: the share of the sun in the open that comes back off walls and paving into the shade. Under cloud it opens about half as far: there
// the shade is hardly darker than the open.
const DAY = { ref: 1.55, pow: 0.6, max: 2.3, back: 0.15, cloud: 0.55 }, ahead = new THREE.Vector3();
function dayEyes(p) {
  const L = dayLight(), sun = L.sun * (0.35 + 0.65 * L.to.y); let sum = 0;
  for (const a of [-0.45, 0, 0.45]) {
    let last = Math.max(0, sunOn(p.x, p.y, p.z, L.to)), wall = false;
    for (const r of [3, 9, 18, 30]) {
      const x = p.x + r * Math.sin(faces + a), z = p.z + r * Math.cos(faces + a), s = wall ? -1 : sunOn(x, groundAt(x, z) + 1.2, z, L.to);
      if (s < 0) wall = true; else last = s;             // (beyond a wall: what the wall itself gets)
      sum += last / 12;
    }
  }
  const light = L.sky * skyAbove(p.x, p.y, p.z) + (DAY.back + sum) * sun;
  seenLight = light; return (Math.min(DAY.max, Math.max(1, (DAY.ref / Math.max(light, 1e-3)) ** DAY.pow)) - 1) * (1 - DAY.cloud * L.cloud);
}
let seenLight = 0, faces = 0;                            // the light last found; the way the walker looks
export const eyeState = () => ({ eyes, eyesTo, light: seenLight, DAY });     // console checks
function eyesOpen(dt) {
  if (!LOOK || FILMING) return;
  if ((eyesNext -= dt) <= 0) {
    eyesNext = 0.25; eyesTo = 1; camera.getWorldDirection(ahead); faces = Math.atan2(ahead.x, ahead.z);
    if (walker.active && uNight.value < 1) eyesTo += dayEyes(camera.position) * uLook.value * (1 - uNight.value);
    if (walker.active && uNight.value > 0) { const p = camera.position; eyesTo += OPEN * uNight.value * uLook.value * less(lightRound(p.x, p.z), LIT) * less(skyAbove(p.x, p.y, p.z), SKY); }
  }
  eyes += (eyesTo - eyes) * (1 - Math.exp(-dt / 0.7));
  openEye(eyes);
}
// Each frame: the ones stuttering out, and what changed sent to the map.
export function tickLamps(dt) {
  for (const d of dying) { d.t += dt; while (d.k < DIE.length && DIE[d.k][0] <= d.t) dimLamp(d.i, DIE[d.k++][1]); }
  if (dying.length) dying = dying.filter(d => d.k < DIE.length);
  stutter(dt); eyesOpen(dt);
  if (uNight.value > 0) sendShops(powerOffAt);
  if (uNight.value > 0 || !loading()) sendLamps();      // (by day it can wait until the map is open)
}
export const lampState = () => ({ lamps: feet.filter(c => c >= 0).length, out: out.reduce((a, b) => a + b, 0), junctions: posts.size, dark: deadSignals.size });   // console checks
