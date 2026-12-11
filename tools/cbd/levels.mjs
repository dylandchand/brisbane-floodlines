// Water levels at the edge of Council's flood maps, against the model's. No surveyed flood marks for the city
// reach are published as data (the flood study calibrated to thousands, but they aren't released), so the
// extents stand in: where Council's mapped edge crosses gently sloping open ground, the water reached the ground
// just inside the edge but not the ground just outside, so Council's level lies between the two (the
// FwDET idea: Cohen et al. 2018). For each such edge cell (open land, an open neighbour outside the extent whose
// ground is 0–0.5 m higher), the level is the mean of the two; the model's level there is the highest water
// surface (ground + deepest water over the recording, spots.bin) within 15 m. Reports the model's level, and
// the held river's peak beside it, minus Council's, overall and by kilometre along the river from the City
// gauge (+ upstream). Edges standing more than 2 m above the river's peak beside them are left out and counted:
// no river flood reaches them (1974's map climbs to 10–12 m at the tile's west edge, other flooding).
// A report, not a test: Council's maps are reconstructions with errors of their own, and
// fitting the model to them would be circular.
// Run: npm run cbd:levels (seconds), after cbd:milestones.
import fs from "fs";
import zlib from "zlib";
import { S, KIND } from "../../src/sim/solver.js";
import { loadCbd } from "../../src/sim/terrain.js";
import { EVENTS, peakSurface } from "../../src/sim/validate.js";
import { DEPTH } from "../../src/sim/replay.js";

const D = new URL("../../public/data/cbd/", import.meta.url);
const read = f => JSON.parse(fs.readFileSync(new URL(f, D)));
const bin = fs.readFileSync(new URL("grid.bin", D));
loadCbd(read("meta.json"), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), read("buildings.json"), null);
const N = S.NX * S.NY, sp = fs.readFileSync(new URL("spots.bin", D)), hl = sp.readUInt32LE(4), head = JSON.parse(sp.subarray(8, 8 + hl));
const peakOf = key => { const k = head.keys.find(q => q.key === key); return k && zlib.gunzipSync(sp.subarray(8 + hl + k.at, 8 + hl + k.at + k.len)).subarray(0, N); };
const open = c => S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING;
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(p * (s.length - 1))]; };
const f = v => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2);
const STEP = 0.5, NEAR = 3;   // ground step across the edge (m); cells searched for model water (3 = 15 m)

// Edge levels for one event, given the model's deepest water per cell (depth(c), m). Returns the counts, and per
// edge cell [model − Council, river beside − Council], all and by kilometre along the river.
export function edgeLevels(ev, depth) {
  const top = peakSurface(ev.peak), all = [], byKm = new Map();
  let n = 0, dry = 0, high = 0;
  for (let j = 1; j < S.NY - 1; j++) for (let i = 1; i < S.NX - 1; i++) {
    const c = j * S.NX + i;
    if (!open(c) || !(S.floods[c] & ev.bit)) continue;
    let zo = Infinity;
    for (const m of [c - 1, c + 1, c - S.NX, c + S.NX]) if (open(m) && !(S.floods[m] & ev.bit)) zo = Math.min(zo, S.z0[m]);
    if (zo === Infinity || zo < S.z0[c] || zo - S.z0[c] > STEP) continue;
    const L = (S.z0[c] + zo) / 2;
    if (L - top[c] > 2) { high++; continue; }
    n++;
    let M = -Infinity;
    for (let dj = -NEAR; dj <= NEAR; dj++) for (let di = -NEAR; di <= NEAR; di++) {
      const m = c + dj * S.NX + di;
      if (open(m) && depth(m) > 0.05) M = Math.max(M, S.z0[m] + depth(m));
    }
    if (M === -Infinity) { dry++; continue; }
    const row = [M - L, top[c] - L];
    all.push(row);
    const km = Math.max(-1, Math.min(3, Math.floor(S.riverKm[c])));
    if (!byKm.has(km)) byKm.set(km, []);
    byKm.get(km).push(row);
  }
  return { n, dry, high, all, byKm };
}

export const median = a => q(a, 0.5);
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) for (const ev of EVENTS) {
  const pk = peakOf(String(ev.year));
  if (!pk) { console.log(`${ev.year}: no recording in spots.bin`); continue; }
  const { n, dry, high, all, byKm } = edgeLevels(ev, c => DEPTH[pk[c]]);
  const m = all.map(r => r[0]), r = all.map(r => r[1]);
  console.log(`\n${ev.year}: ${n} edge cells on gentle ground; the model has no water within 15 m of ${dry} (${Math.round(100 * dry / n)}%)${high ? `; ${high} more stand over 2 m above the river, left out` : ""}`);
  console.log(`  model − Council: median ${f(q(m, 0.5))} m, middle half ${f(q(m, 0.25))} to ${f(q(m, 0.75))}, within 0.3 m ${Math.round(100 * m.filter(v => Math.abs(v) <= 0.3).length / m.length)}%`);
  console.log(`  held river's peak beside − Council: median ${f(q(r, 0.5))} m, middle half ${f(q(r, 0.25))} to ${f(q(r, 0.75))}`);
  for (const k of [...byKm.keys()].sort((a, b) => a - b)) {
    const v = byKm.get(k);
    console.log(`    ${k < 0 ? "downstream" : `${k}–${k + 1} km up`}`.padEnd(18) + `${String(v.length).padStart(4)} cells: model ${f(q(v.map(x => x[0]), 0.5))}, river ${f(q(v.map(x => x[1]), 0.5))}`);
  }
}
