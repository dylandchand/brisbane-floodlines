// Every flood at every spot (public/data/cbd/spots.bin, written by tools/cbd/milestones.mjs from the
// recordings): for each recording, each cell's deepest water and the first 10-minute frame it stood over 5 cm.
// The inspect card reads it to say what each flood did at a spot, whichever recording is playing.
// Format: "FLSP", Uint32 header length, header JSON { NX, NY, keys: [{ key, clock0, step, frames, at, len }] },
// then one gzip blob per key: Uint8[N] peak depth codes (replay.js DEPTH), then Uint16[N] first frames
// (0xFFFF: never wet).
import { DEPTH } from "../sim/replay.js";

let spots = null;   // [{ key, clock0, step, peak: Uint8Array, first: Uint16Array }]

const inflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

// Read spots.bin (an ArrayBuffer) for a tile of NX × NY cells; quietly leaves nothing if it doesn't fit.
export async function setSpots(buf, NX, NY) {
  spots = null;
  if (!buf) return;
  const u8 = new Uint8Array(buf), len = new DataView(buf).getUint32(4, true);
  if (String.fromCharCode(...u8.subarray(0, 4)) !== "FLSP") return;
  const head = JSON.parse(new TextDecoder().decode(u8.subarray(8, 8 + len)));
  if (head.NX !== NX || head.NY !== NY) return;
  const N = NX * NY, base = 8 + len, out = [];
  for (const k of head.keys) {
    const raw = await inflate(u8.subarray(base + k.at, base + k.at + k.len));
    if (raw.length !== N * 3) continue;
    const copy = raw.slice();
    out.push({ key: k.key, clock0: k.clock0, step: k.step, peak: copy.subarray(0, N), first: new Uint16Array(copy.buffer, N, N) });
  }
  spots = out;
}
export const hasSpots = () => !!spots?.length;
// Recording `key`'s deepest water per cell (Uint8 depth codes, replay.js DEPTH), or null if it isn't loaded.
export const spotPeaks = key => spots?.find(q => q.key === key)?.peak || null;
// Recording `key`'s entry: { key, clock0, step, peak, first } (first: the frame each cell first stood over 5 cm,
// 0xFFFF never), or null.
export const spotEntry = key => spots?.find(q => q.key === key) || null;

// What recording `key` did over `cells` (a spot, or a building's ring): the deepest water (m) and when water
// first stood there (ms since the epoch, or null if it stayed dry). Null if that recording isn't loaded.
export function spotFlood(key, cells) {
  const s = spots?.find(q => q.key === key);
  if (!s) return null;
  let peak = 0, first = 0xffff;
  for (const c of cells) { peak = Math.max(peak, DEPTH[s.peak[c]]); first = Math.min(first, s.first[c]); }
  return { peak, first: first === 0xffff ? null : s.clock0 + first * s.step * 1000 };
}

// The spread of the uncertainty runs (public/data/cbd/ranges.bin, tools/cbd/spread.mjs): for the real 2022 and
// 2011 floods, each cell's deepest water in the lowest and the highest of the runs with the river's slope, the
// drain grates, the ground's roughness and (2022) the valves changed one at a time. "FLRG", Uint32 header length,
// header JSON { NX, NY, keys: [{ key, runs, at, len }] }, then per key a gzip blob of Uint8[N] low codes and
// Uint8[N] high codes (replay.js DEPTH).
let ranges = null;   // [{ key, runs, lo: Uint8Array, hi: Uint8Array }]
export async function setRanges(buf, NX, NY) {
  ranges = null;
  if (!buf) return;
  const u8 = new Uint8Array(buf), len = new DataView(buf).getUint32(4, true);
  if (String.fromCharCode(...u8.subarray(0, 4)) !== "FLRG") return;
  const head = JSON.parse(new TextDecoder().decode(u8.subarray(8, 8 + len)));
  if (head.NX !== NX || head.NY !== NY) return;
  const N = NX * NY, base = 8 + len, out = [];
  for (const k of head.keys) {
    const raw = await inflate(u8.subarray(base + k.at, base + k.at + k.len));
    const R = k.runs.length, K = k.differ ?? -1;
    if (raw.length === N * 2) out.push({ key: k.key, runs: k.runs, lo: raw.subarray(0, N), hi: raw.subarray(N), at: null, per: null });
    else if (K >= 0 && raw.length === N * 2 + R * K) {
      const lo = raw.subarray(0, N), hi = raw.subarray(N, 2 * N), at = new Int32Array(K);
      for (let c = 0, n = 0; c < N; c++) if (lo[c] !== hi[c]) at[n++] = c;
      out.push({ key: k.key, runs: k.runs, lo, hi, at, per: raw.subarray(2 * N) });
    }
  }
  ranges = out;
}
// The range of deepest water over `cells` (a spot, or a building's ring, taken as its deepest cell) across the
// runs, in m, or null when that flood wasn't run. The low end is the deepest of the cells' lows, which can sit
// a little under the true lowest run where different runs are lowest at different cells.
export const allRanges = () => ranges;
export function spotRange(key, cells) {
  const r = ranges?.find(q => q.key === key);
  if (!r) return null;
  let lo = 0, hi = 0;
  for (const c of cells) { lo = Math.max(lo, DEPTH[r.lo[c]]); hi = Math.max(hi, DEPTH[r.hi[c]]); }
  return { lo, hi, runs: r.runs.length };
}

// Each run's deepest water over `cells` (a spot, or a building's ring: its deepest cell), in m, in the order of
// `runs` (base first), or null where the runs weren't shipped one by one. For counting the runs in which water
// reached a door.
export function spotRuns(key, cells) {
  const r = ranges?.find(q => q.key === key);
  if (!r?.per) return null;
  const R = r.runs.length, K = r.at.length, out = new Float32Array(R);
  for (const c of cells) {
    let lo = 0, hi = K - 1, n = -1;                  // r.at is sorted: binary search
    while (lo <= hi) { const m = (lo + hi) >> 1; if (r.at[m] < c) lo = m + 1; else if (r.at[m] > c) hi = m - 1; else { n = m; break; } }
    for (let k = 0; k < R; k++) out[k] = Math.max(out[k], DEPTH[r.lo[c] + (n < 0 ? 0 : r.per[k * K + n])]);
  }
  return { runs: r.runs, depth: out };
}

// Called once spots.bin and ranges.bin have been read (panels.js loadExtras), for whatever waits on them: a shared
// link that opens a building's card (ui/inspect.js).
const waiting = [];
let loadedAll = false;
export function onSpotsLoaded(f) { if (loadedAll) f(); else waiting.push(f); }
export function spotsLoaded() { loadedAll = true; for (const f of waiting.splice(0)) f(); }
