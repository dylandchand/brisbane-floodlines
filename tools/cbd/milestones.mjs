// Milestones for the timeline, read from the saved recordings (public/data/cbd/replay-<year>.bin, made by
// npm run cbd:record), so they describe exactly what the page plays. For every 10-minute frame: buildings with
// water at the door (a ring cell deeper than 0.15 m, as houseWet) and open land under more than 5 cm (as the
// scorecard). Then the moments worth marking:
//   first    the first building back from the river (no ring cell within 25 m of the held river) with water
//            at the door: the moment water gets inland. Riverside buildings get wet from the first frames, as
//            the banks start filled to 2 m.
//   road     the first main road (primary, secondary or trunk in OSM) under more than 15 cm along 15 m of it
//   rise     the fastest rise: the most buildings newly wet over an hour
//   most     the most buildings with water at the door at once
//   dry      the last of them clear of water, if that happens before the recording ends
// The gauge peak is in the recording's header already. Writes public/data/cbd/milestones.json (a few KB).
// Run: npm run cbd:milestones (seconds), after cbd:record.
import fs from "fs";
import zlib from "zlib";
import { S, KIND } from "../../src/sim/solver.js";
import { loadCbd } from "../../src/sim/terrain.js";
import { EVENTS } from "../../src/sim/validate.js";
import { openReplay, DEPTH } from "../../src/sim/replay.js";

const D = new URL("../../public/data/cbd/", import.meta.url);
const read = f => JSON.parse(fs.readFileSync(new URL(f, D)));
const bin = fs.readFileSync(new URL("grid.bin", D));
loadCbd(read("meta.json"), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), read("buildings.json"), read("drains.json"));
const places = read("places.json");
const N = S.NX * S.NY;
const nearRiver = new Uint8Array(N);
for (const c of S.held) {
  const i = c % S.NX, j = (c / S.NX) | 0;
  for (let dj = -5; dj <= 5; dj++) for (let di = -5; di <= 5; di++) {
    const ii = i + di, jj = j + dj;
    if (ii >= 0 && jj >= 0 && ii < S.NX && jj < S.NY && di * di + dj * dj <= 25) nearRiver[jj * S.NX + ii] = 1;
  }
}
const inland = new Set(S.houses.filter(hs => !hs.ring.some(c => nearRiver[c])));

// Main roads sampled every 5 m along their lines, as cell indices (no river or building cells).
const roads = places.streets.filter(s => s.r >= 3).map(s => {
  const cells = [];
  for (let k = 2; k < s.p.length; k += 2) {
    const ax = s.p[k - 2], ay = s.p[k - 1], bx = s.p[k], by = s.p[k + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 5));
    for (let q = 0; q < n; q++) {
      const x = ax + (bx - ax) * q / n, y = ay + (by - ay) * q / n, i = Math.floor(x / S.DX), j = Math.floor(y / S.DX);
      if (i < 0 || j < 0 || i >= S.NX || j >= S.NY) continue;
      const c = j * S.NX + i;
      if (S.kind[c] !== KIND.CHANNEL && S.kind[c] !== KIND.BUILDING && cells.at(-1) !== c) cells.push(c);
    }
  }
  return { n: s.n, cells };
});

const local = ms => new Date(ms + 10 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
const out = { note: "Made by tools/cbd/milestones.mjs from the recordings. t: seconds into the recording. wet: buildings with water at the door, land: open land under water (0.1 ha), one per 10-minute frame.", events: {} };

for (const ev of EVENTS) {
  const file = new URL(`replay-${ev.year}.bin`, D);
  if (!fs.existsSync(file)) { console.log(`${ev.year}: no recording`); continue; }
  const r = await openReplay(fs.readFileSync(file), b => new Uint8Array(zlib.gunzipSync(b)), 2);
  const { header: hd, cells } = r, at = new Int32Array(N).fill(-1);
  cells.forEach((c, i) => { at[c] = i; });
  const depth = (d, c) => (at[c] < 0 ? 0 : DEPTH[d[at[c]]]);
  const wet = [], land = [], firstWet = new Map();
  let road = null;
  for (let k = 0; k < hd.frames; k++) {
    await r.ready(k);
    const d = r.frame(k).d;
    let nw = 0;
    for (const hs of S.houses) {
      if (!hs.ring.some(c => depth(d, c) > 0.15)) continue;
      nw++;
      if (!firstWet.has(hs)) firstWet.set(hs, k);
    }
    let nl = 0;
    for (let i = 0; i < cells.length; i++) { const c = cells[i]; if (S.kind[c] !== KIND.BUILDING && DEPTH[d[i]] > 0.05) nl++; }
    wet.push(nw); land.push(Math.round(nl * S.DX * S.DX / 1e3));
    if (!road) for (const rd of roads) {
      let run = 0;
      for (const c of rd.cells) { run = depth(d, c) > 0.15 ? run + 1 : 0; if (run >= 3) break; }
      if (run >= 3) { road = { k, n: rd.n }; break; }
    }
  }
  const T = k => k * hd.step, marks = [];
  const back = [...firstWet].filter(([hs]) => inland.has(hs)), k1 = back.length ? Math.min(...back.map(([, k]) => k)) : -1;
  if (k1 >= 0) {
    const named = back.filter(([, k]) => k === k1).map(([hs]) => hs.name).filter(Boolean);
    marks.push({ kind: "first", t: T(k1), label: "Water reaches buildings back from the river", detail: named[0] || null });
  }
  const hour = Math.round(3600 / hd.step);
  let kr = -1, rise = 0;
  for (let k = hour; k < wet.length; k++) if (wet[k] - wet[k - hour] > rise) { rise = wet[k] - wet[k - hour]; kr = k; }
  if (rise >= 5) marks.push({ kind: "rise", t: T(kr - hour), label: "Fastest rise", detail: `${rise} more buildings wet in an hour` });
  if (road) marks.push({ kind: "road", t: T(road.k), label: "First main road under water", detail: road.n });
  const most = Math.max(...wet), km = wet.indexOf(most);
  if (most > 0) marks.push({ kind: "most", t: T(km), label: "Most buildings wet", detail: `${most} at once` });
  const kd = wet.findIndex((v, k) => k > km && v === 0);
  if (kd > 0) marks.push({ kind: "dry", t: T(kd), label: "Last building clear", detail: null });
  marks.sort((a, b) => a.t - b.t);
  out.events[ev.year] = { frames: hd.frames, step: hd.step, wet, land, start: wet[0], marks };
  console.log(`${ev.year}: ${hd.frames} frames, peak at ${local(hd.clock0 + hd.peak * 1000)}; most wet ${most}`);
  for (const m of marks) console.log(`  ${local(hd.clock0 + m.t * 1000)}  ${m.label}${m.detail ? `: ${m.detail}` : ""}`);
}
fs.writeFileSync(new URL("milestones.json", D), JSON.stringify(out));
console.log(`wrote public/data/cbd/milestones.json (${(fs.statSync(new URL("milestones.json", D)).size / 1e3).toFixed(1)} KB)`);
