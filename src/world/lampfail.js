// Street lamps and traffic lights the flood puts out. Once water has stood half a metre up a lamp post (where the little door to its
// wiring is) the lamp is dead for the rest of the flood; near someone on foot it stutters for a couple of seconds first. A junction's
// signals all go when any of its posts stands that deep. In a recording the running peak says how deep it has been, so a scrub or
// a shared link is right at once; the live model remembers its own. Drawn from the model's water by a rule: which lamps
// really failed isn't in any record used here, nor is the power being shut off by area.
//
// The lamp's light on the ground, its glint in water and its own head all come from the night light map (nightlight.js dimLamp).
import { S } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { camera } from "../render/engine.js";
import { uNight } from "../render/sky.js";
import { walker } from "../camera/walk.js";
import { dimLamp, sendLamps } from "./nightlight.js";
import { deadSignals } from "./streetlife.js";
import { loading } from "../ui/loader.js";
import { cut } from "./power.js";

const DEEP = 0.5, NEAR = 140;
const DIE = [[0, 0.25], [0.09, 1], [0.5, 0.1], [0.58, 0.85], [0.7, 0], [1.05, 0.7], [1.12, 0.15], [1.2, 0.9], [1.75, 0], [2.3, 0.35], [2.36, 0]];   // s, share of its light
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
  posts = new Map(); deadSignals.clear(); dying = []; out = new Uint8Array(lamps.length); lastT = NaN;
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
    let deep = false; for (const c of cells) if (cut?.(...spot(c), true) || deepAt(c, use) > DEEP) { deep = true; break; }
    if (sim.dry) deadSignals.delete(g); else if (deep) deadSignals.add(g); else if (!keeps) deadSignals.delete(g);
  }
}
const spot = c => [((c % S.NX) + 0.5 - S.NX / 2) * S.DX, (Math.floor(c / S.NX) + 0.5 - S.NY / 2) * S.DX], where = i => spot(feet[i]);
// Each frame: the ones stuttering out, and what changed sent to the map.
export function tickLamps(dt) {
  for (const d of dying) { d.t += dt; while (d.k < DIE.length && DIE[d.k][0] <= d.t) dimLamp(d.i, DIE[d.k++][1]); }
  if (dying.length) dying = dying.filter(d => d.k < DIE.length);
  if (uNight.value > 0 || !loading()) sendLamps();      // (by day it can wait until the map is open)
}
export const lampState = () => ({ lamps: feet.filter(c => c >= 0).length, out: out.reduce((a, b) => a + b, 0), junctions: posts.size, dark: deadSignals.size });   // console checks
