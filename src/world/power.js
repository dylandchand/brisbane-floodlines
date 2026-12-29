// Buildings that have lost their lights. Once floodwater has stood at a building's door (over the step, as the pink
// roofs count it: solver.js houseWet) its power is off for the rest of the flood: no lit windows, signs, crown or
// floodlights, no open shops, nobody inside (city.js, wharf.js). It stays off after the water leaves, as switchrooms
// and basements take days to dry out and be made safe. In a recording the running peak says which doors have been
// wet, so a scrub or a shared link is right at once; the live model remembers its own. On the normal day of "See it
// dry" everything is on. Drawn from the model's water by a rule: which buildings really lost power isn't in any record
// used here, and dry buildings keep their lights although the network was shut off by area.
//
// One byte per model cell (255 on the cells of a building without power), read with textureLoad, so it needs no
// sampler and no attribute on the city mesh (already at WebGPU's eight vertex buffers).
import * as THREE from "three/webgpu";
import { textureLoad, ivec2, vec2, clamp, floor, max } from "three/tsl";
import { S, houseWet } from "../sim/solver.js";
import { sim } from "../sim/client.js";
import { city } from "./city.js";
import { shopsChanged } from "./nightlight.js";

const DOOR = 0.15;
let tex = null, off = new Uint8Array(0), lastT = NaN, key = null, cells = [], cellsFor = null;

function powerTexture() {
  if (tex?.image.width === S.NX && tex.image.height === S.NY) return tex;
  tex?.dispose();
  tex = new THREE.DataTexture(new Uint8Array(S.NX * S.NY), S.NX, S.NY, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  off = new Uint8Array(0);
  return tex;
}

// TSL: 1 on a wall (position p, outward normal n) of a building without power. The cells just behind the wall are asked,
// 1 and 3 m in (updatePower marks the open cells a wall runs through as well).
export function powerOff(p, n) {
  const t = powerTexture(), top = vec2(S.NX - 1, S.NY - 1);
  const at = d => textureLoad(t, ivec2(clamp(floor(p.xz.sub(n.xz.mul(d)).div(S.DX).add(vec2(S.NX / 2, S.NY / 2))), vec2(0), top))).x;
  return max(at(1), at(3));
}

// The cells each building's drawn walls stand in: its own in the model, and the open cells its outline runs through
// (a cell is a building only when mostly covered, so a wall's end often stands in an open one). A cell two buildings
// share goes to the one the model gives it, else to the first.
function wallCells(hs) {
  const owner = new Int32Array(S.NX * S.NY).fill(-1), out = hs.map(h => [...h.cells]);
  hs.forEach((h, i) => h.cells.forEach(c => { owner[c] = i; }));
  hs.forEach((h, i) => {
    const r = city.data?.buildings?.[h.b]?.rings?.[0];
    if (!r) return;
    let area = 0; for (let k = 0, j = r.length - 2; k < r.length; j = k, k += 2) area += r[j] * r[k + 1] - r[k] * r[j + 1];
    const turn = area > 0 ? 1 : -1;
    for (let k = 0, j = r.length - 2; k < r.length; j = k, k += 2) {
      const dx = r[k] - r[j], dy = r[k + 1] - r[j + 1], L = Math.hypot(dx, dy) || 1, ix = -dy / L * turn, iy = dx / L * turn;
      for (let t = 0; t <= L; t += 1) for (const d of [1, 3]) {
        const x = Math.floor((r[j] + dx * t / L + ix * d) / S.DX), y = Math.floor((r[j + 1] + dy * t / L + iy * d) / S.DX);
        if (x < 0 || y < 0 || x >= S.NX || y >= S.NY) continue;
        const c = y * S.NX + x;
        if (owner[c] < 0) { owner[c] = i; out[i].push(c); }
      }
    }
  });
  return out;
}

// Films only (film.js, a shot's `dark`): the power cut by area, as it was in 2011, whatever the water has reached. fn(x, z) in world
// metres says whether it is off there; null for the site's own rule.
export let cut = null;
export function cutPower(fn) { cut = fn; lastT = NaN; }

// What the shops at a cell throw on the ground goes with it (nightlight.js).
const changedAt = c => shopsChanged((c % S.NX + 0.5 - S.NX / 2) * S.DX, (Math.floor(c / S.NX) + 0.5 - S.NY / 2) * S.DX);
function allOn(d) { d.forEach((v, c) => { if (v) changedAt(c); }); d.fill(0); tex.needsUpdate = true; }

// After each water update (world/index.js).
export function updatePower() {
  const hs = S.houses, d = powerTexture().image.data, t = S.time;
  const back = !(t >= lastT - 1), k = sim.recording || S.scene;
  if (off.length !== hs.length) { off = new Uint8Array(hs.length); allOn(d); }
  if (cellsFor !== hs) { cells = wallCells(hs); cellsFor = hs; off.fill(0); allOn(d); }
  const fresh = back || k !== key; lastT = t; key = k;
  const pk = !sim.dry && sim.recording ? sim.recordedPeak() : null, usePk = pk && pk.length === S.h.length;
  let changed = false;
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    const on = sim.dry ? 0 : cut?.((h.i + 0.5 - S.NX / 2) * S.DX, (h.j + 0.5 - S.NY / 2) * S.DX) ? 1 : (usePk ? h.ring.some(c => pk[c] > DOOR) : (!fresh && off[i])) || houseWet(h) ? 1 : 0;
    if (on === off[i]) continue;
    off[i] = on; changed = true;
    for (const c of cells[i]) { d[c] = on ? 255 : 0; changedAt(c); }
  }
  if (changed) tex.needsUpdate = true;
}
export const powerOffAt = (x, z) => { const i = Math.floor(x / S.DX + S.NX / 2), j = Math.floor(z / S.DX + S.NY / 2); return i >= 0 && j >= 0 && i < S.NX && j < S.NY && !!tex?.image.data[j * S.NX + i]; };   // for people.js: at a point (world metres) inside a building
export const powerState = () => ({ off: off.reduce((a, b) => a + b, 0), of: off.length });   // console checks
