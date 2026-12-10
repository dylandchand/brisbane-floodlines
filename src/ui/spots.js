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

// What recording `key` did over `cells` (a spot, or a building's ring): the deepest water (m) and when water
// first stood there (ms since the epoch, or null if it stayed dry). Null if that recording isn't loaded.
export function spotFlood(key, cells) {
  const s = spots?.find(q => q.key === key);
  if (!s) return null;
  let peak = 0, first = 0xffff;
  for (const c of cells) { peak = Math.max(peak, DEPTH[s.peak[c]]); first = Math.min(first, s.first[c]); }
  return { peak, first: first === 0xffff ? null : s.clock0 + first * s.step * 1000 };
}
